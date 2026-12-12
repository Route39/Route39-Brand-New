import { Injectable, Logger } from '@nestjs/common';
import {
  DispatchConfig,
  RideOfferRedisService,
  RideOfferDTO,
  PubSubService,
  DriverEventType,
  DriverNotificationService,
  DriverRedisService,
  DriverRedisSnapshot,
  DriverEphemeralMessageType,
  OrderStatus,
  ActiveOrderCommonRedisService,
} from "@ridy/database";
import { calculateHaversineDistance } from "../driver-profile.service";
import { SharedOrderService } from "@ridy/database";

@Injectable()
export class DispatchPubSubService {
  constructor(
    private readonly pubsubService: PubSubService,
    private readonly orderRedisService: RideOfferRedisService,
    private readonly driverNotificationService: DriverNotificationService,
    private readonly driverRedisService: DriverRedisService,
    private readonly activeOrderRedisService: ActiveOrderCommonRedisService,
    private readonly sharedOrderService: SharedOrderService,
  ) {}

  /**
   * Real driving distance (metres) and time (seconds) from the driver to the
   * pickup, so the push shows the road distance and not a straight line.
   * Returns {} when unknown or slow (over 1.5 s), so the push goes out as before.
   */
  private async roadPickupFields(
    from: { lat: number; lng: number } | undefined | null,
    order: RideOfferDTO,
  ): Promise<Record<string, string>> {
    const pickup = order.waypoints?.[0]?.location;
    if (!from || !pickup) return {};
    try {
      const route = await Promise.race([
        this.sharedOrderService.getRouteDistance([from, pickup]),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 1500)),
      ]);
      if (!route || !(route.distance > 0)) return {};
      return {
        pickupDistance: Math.round(route.distance).toString(),
        pickupDuration: Math.round(route.duration).toString(),
      };
    } catch {
      return {};
    }
  }

  private async isAvailable(driver: any, orderId: number): Promise<boolean> {
    const active: string[] = driver?.activeOrderIds ?? [];
    if (active.length === 0) return true;
    if (process.env.QUEUED_RIDES_ENABLED !== 'true' || active.length > 1) return false;
    const cur = await this.activeOrderRedisService.getActiveOrder(String(active[0]));
    if (!cur || cur.status !== OrderStatus.Started) return false;
    const drop = cur.waypoints?.[cur.waypoints.length - 1]?.location;
    const meta = await this.orderRedisService.getRideOfferMetadata(orderId);
    if (!drop || !driver.location || !meta?.pickupLocation) return false;
    const toDrop = calculateHaversineDistance(driver.location, drop);
    const pickupToDrop = calculateHaversineDistance(meta.pickupLocation, drop);
    return toDrop <= Number(process.env.QUEUED_DRIVER_TO_DROP_M ?? 1500) &&
      pickupToDrop <= Number(process.env.QUEUED_PICKUP_TO_DROP_M ?? 2000);
  }

  /**
   * Broadcast mode: Notify multiple drivers at once
   */
  async broadcastOrder(
    orderId: number,
    driverIds: number[],
    expireInSeconds: number,
  ) {
    // Filter out drivers who already have pending offers or active orders,
    // and reuse the fetched Redis snapshot to avoid a second lookup per driver.
    const availableDrivers = new Map<number, DriverRedisSnapshot>();
    const snapshots = await Promise.all(
      driverIds.map(async (driverId) => ({
        driverId,
        driver: await this.driverRedisService.getOnlineDriverMetaData(
          driverId.toString(),
        ),
      })),
    );

    for (const { driverId, driver } of snapshots) {
      if (!driver) continue;
      const hasPendingOffers =
        driver.rideOfferIds && driver.rideOfferIds.length > 0;
      if (!hasPendingOffers && (await this.isAvailable(driver, orderId))) {
        availableDrivers.set(driverId, driver);
      }
    }

    if (availableDrivers.size === 0) {
      return; // No available drivers in this wave
    }

    const availableDriverIds = Array.from(availableDrivers.keys());

    // Update Redis with only available drivers
    await this.orderRedisService.offerRide({
      orderId: orderId.toString(),
      driverIds: availableDriverIds.map((id) => id.toString()),
      offerExpiresAt: new Date(Date.now() + expireInSeconds * 1000),
    });

    // Then fetch the updated payload to send to drivers
    const order = await this.buildOrderPayload(orderId);
    const pushData = this.buildPushNotificationData(order);
    // Ask Google for the road distance only for the 5 nearest drivers in this
    // wave; the rest keep the straight-line estimate already in the push.
    const wavePickup = order.waypoints?.[0]?.location;
    const roadCallDriverIds = new Set<number>(
      wavePickup
        ? Array.from(availableDrivers.entries())
            .filter(([, d]) => !!d?.location)
            .sort(
              ([, x], [, y]) =>
                calculateHaversineDistance(x.location!, wavePickup) -
                calculateHaversineDistance(y.location!, wavePickup),
            )
            .slice(0, 5)
            .map(([id]) => id)
        : [],
    );
    const riderFullName = order.passenger
      ? [order.passenger.firstName, order.passenger.lastName]
          .filter(Boolean)
          .join(' ') || null
      : null;

    await Promise.all(
      Array.from(availableDrivers.entries()).map(async ([driverId, driver]) => {
        const roadFields = roadCallDriverIds.has(driverId)
          ? await this.roadPickupFields(driver.location, order)
          : {};
        Promise.resolve(
          this.driverNotificationService.requests(
            driver.fcmTokens || [],
            orderId,
            {
              ...pushData,
              ...this.buildPickupLegData(order, driver.location),
              ...roadFields,
            },
          ),
        ).catch((err) =>
          Logger.warn(
            `Failed to send push notification to driver ${driverId} for order ${orderId}`,
            err,
          ),
        );
        await this.driverRedisService.createEphemeralMessage(
          driverId.toString(),
          {
            messageId: `${orderId}-${driverId}-${Date.now()}`,
            type: DriverEphemeralMessageType.RideReceived,
            orderId,
            createdAt: new Date(),
            expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
            riderFullName,
            riderProfileUrl: order.passenger?.profilePicture ?? null,
            serviceName: order.serviceName ?? null,
            serviceImageUrl: order.serviceImageAddress ?? null,
            amount: order.fareEstimate ?? null,
          },
        );

        await this.pubsubService.publish(
          'driver.event',
          {
            driverId,
          },
          {
            type: DriverEventType.RideOfferReceived,
            rideOffer: order,
            driverId,
            orderId,
          },
        );
      }),
    );
  }

  /**
   * Sequential mode: Notify one driver at a time per attempt
   * @param isFirstDispatch - true only on the very first dispatch attempt (retryCount === 0 && currentCandidateIndex === 0)
   * @returns true if offer was sent, false if driver was unavailable
   */
  async sequentialDispatch(
    orderId: number,
    driverIds: number[],
    config: DispatchConfig,
    currentCandidateIndex: number,
    isFirstDispatch = false,
  ): Promise<boolean> {
    if (driverIds.length === 0) return false;

    const driverId = driverIds[currentCandidateIndex];

    // Revoke from previous driver (skip only on the very first dispatch)
    // On subsequent rounds (when currentCandidateIndex wraps to 0), we need to revoke from the last driver
    if (!isFirstDispatch) {
      const previousDriverIndex =
        currentCandidateIndex === 0
          ? driverIds.length - 1
          : currentCandidateIndex - 1;
      const previousDriverId = driverIds[previousDriverIndex];
      await this.orderRedisService.removeRideOfferFromDriverOffers({
        orderId: orderId.toString(),
        driverIds: [previousDriverId.toString()],
      });
      await this.pubsubService.publish(
        'driver.event',
        {
          driverId: previousDriverId,
        },
        {
          type: DriverEventType.RideOfferRevoked,
          orderId,
          driverId: previousDriverId,
        },
      );
    }

    // Check if current driver already has a pending offer or active order
    const driver = await this.driverRedisService.getOnlineDriverMetaData(
      driverId.toString(),
    );
    const hasPendingOffers = driver?.rideOfferIds && driver.rideOfferIds.length > 0;
    const hasActiveOrders = driver?.activeOrderIds && driver.activeOrderIds.length > 0;

    if (!driver || hasPendingOffers || !(await this.isAvailable(driver, orderId))) {
      // Driver busy or offline - don't send offer, processor should move to next immediately
      return false;
    }

    // Send offer to current driver
    await this.orderRedisService.offerRide({
      orderId: orderId.toString(),
      driverIds: [driverId.toString()],
      offerExpiresAt: new Date(
        Date.now() +
          (config.sequentialConfig?.perDriverTimeoutSeconds ?? 30) * 1000,
      ),
    });

    const order = await this.buildOrderPayload(orderId);

    // Push notification: this is what wakes the driver app when it's
    // backgrounded/closed (the websocket pubsub publish below only reaches
    // an actively-connected app, i.e. one that's open in the foreground).
    this.driverNotificationService.requests(
      driver?.fcmTokens || [],
      orderId,
      {
        ...this.buildPushNotificationData(order),
        ...this.buildPickupLegData(order, driver?.location),
        ...(await this.roadPickupFields(driver?.location, order)),
      },
    );

    await this.pubsubService.publish(
      'driver.event',
      {
        driverId: driverId,
      },
      {
        type: DriverEventType.RideOfferReceived,
        rideOffer: order,
        driverId: driverId,
        orderId: orderId,
      },
    );
    return true;
  }

  /**
   * Driver -> pickup leg for the incoming-ride overlay: straight-line distance
   * from the driver's last known location to the pickup, padded by a road
   * factor, plus an ETA at an average city speed. Values are strings in
   * metres / seconds (FCM data must be flat string maps); empty if unknown.
   */
  private buildPickupLegData(
    order: RideOfferDTO,
    driverLocation?: { lat: number; lng: number } | null,
  ): Record<string, string> {
    const pickup = order.waypoints?.[0]?.location;
    if (!driverLocation || !pickup) {
      return { pickupDistance: '', pickupDuration: '' };
    }
    const roadFactor = Number(process.env.PICKUP_ROAD_FACTOR ?? 1.3);
    const speedKmh = Number(process.env.PICKUP_AVG_SPEED_KMH ?? 25);
    const meters =
      calculateHaversineDistance(driverLocation, pickup) * roadFactor;
    const seconds = meters / ((speedKmh * 1000) / 3600);
    return {
      pickupDistance: Math.round(meters).toString(),
      pickupDuration: Math.round(seconds).toString(),
    };
  }

  /**
   * Shapes the fields the driver app needs to render its incoming-ride
   * overlay/heads-up UI straight from the FCM `data` payload, without
   * waiting on a GraphQL round trip first. FCM data payloads must be flat
   * string maps, so every value is stringified.
   */
  private buildPushNotificationData(order: RideOfferDTO): Record<string, string> {
    const pickup = order.waypoints?.[0];
    return {
      fareEstimate: order.fareEstimate?.toString() ?? '',
      currency: order.currency ?? '',
      distance: order.distance?.toString() ?? '',
      duration: order.duration?.toString() ?? '',
      serviceName: order.serviceName ?? '',
      pickupAddress: pickup?.address ?? '',
      expiresAt: order.expiresAt?.toISOString() ?? '',
    };
  }

  /**
   * Helper to shape order payload sent to the client
   */
  private async buildOrderPayload(orderId: number): Promise<RideOfferDTO> {
    return this.orderRedisService.getRideOfferMetadataAsRideOffer(
      orderId.toString(),
    );
  }
}
