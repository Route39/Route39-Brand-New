import { Injectable, Logger } from '@nestjs/common';
import {
  DispatchConfig,
  DriverRedisService,
  RideOfferRedisService,
  Point,
  RadiusExpansionConfig,
  DriverRedisSnapshot,
  ServiceService,
} from '@ridy/database';
import { calculateHaversineDistance } from './driver-profile.service';

@Injectable()
export class DriverSelectionService {
  constructor(
    private readonly rideOfferRedisService: RideOfferRedisService,
    private readonly orderRedisService: RideOfferRedisService,
    private readonly driverRedisService: DriverRedisService,
    private readonly serviceService: ServiceService,
  ) {}

  logger = new Logger(DriverSelectionService.name);

  async getRankedDrivers(input: {
    orderId: number;
    config: DispatchConfig;
    radiusStep?: number;
  }): Promise<number[]> {
    const { orderId, config, radiusStep = 0 } = input;
    this.logger.debug(`Getting ranked drivers for order ${orderId} (radiusStep=${radiusStep})`);

    const existingCandidates =
      await this.rideOfferRedisService.getOrderCandidates(orderId.toString());
    const orderMetadata = await this.orderRedisService.getRideOfferMetadata(
      orderId.toString(),
    );

    if (existingCandidates.length > 0 && radiusStep === 0) {
      this.logger.debug(
        `Found ${existingCandidates.length} existing candidates for order ${orderId}`,
      );
      return existingCandidates.map((driver) => Number(driver.driverId));
    }

    if (!orderMetadata) {
      this.logger.warn(`Order metadata not found for order ${orderId}`);
      return existingCandidates.map((driver) => Number(driver.driverId));
    }

    // Per-service "Notification radius" (admin panel -> Services). When it is
    // empty, fall back to the dispatch config's maxSearchRadiusMeters.
    const service = await this.serviceService.getWithId(
      Number(orderMetadata.serviceId),
    );
    const baseSearchRadius =
      service?.notificationRadius && service.notificationRadius > 0
        ? service.notificationRadius
        : config.maxSearchRadiusMeters;

    const extraMeters =
      radiusStep > 0 && config.radiusExpansion?.enabled
        ? radiusStep * (config.radiusExpansion.stepMeters ?? 0)
        : 0;
    const effectiveRadius = baseSearchRadius + extraMeters;

    const rawDrivers = await this.driverRedisService.getSuitableDriversForOrder({
      point: orderMetadata.pickupLocation,
      distance: effectiveRadius,
      serviceId: Number(orderMetadata.serviceId),
      maxCount: 30,
    });
    this.logger.debug(
      `Found ${rawDrivers.length} drivers within ${effectiveRadius}m for order ${orderId}`,
    );

    const existingIds = new Set(existingCandidates.map((c) => String(c.driverId)));
    const newDrivers = rawDrivers.filter((d) => !existingIds.has(String(d.id)));

    let scoredDrivers = this.applyScoring(
      orderMetadata.pickupLocation,
      newDrivers,
      config.scoring,
    );
    this.logger.debug(
      `Scored ${scoredDrivers.length} new drivers for order ${orderId}`,
    );

    if (config.radiusExpansion?.enabled) {
      scoredDrivers = this.applyRadiusExpansion(
        scoredDrivers,
        config.radiusExpansion,
        effectiveRadius,
        orderMetadata.pickupLocation,
      );
      this.logger.debug(
        `Applied radius expansion (${effectiveRadius}m), ${scoredDrivers.length} drivers remaining for order ${orderId}`,
      );
    }

    const newCandidates = scoredDrivers.map((d) => {
      const distance = calculateHaversineDistance(
        orderMetadata.pickupLocation,
        d.location,
      );
      return {
        driverId: String(d.id),
        distance,
        rejectedAt: undefined,
        score: d.score,
      };
    });

    const mergedCandidates = [...existingCandidates, ...newCandidates];
    if (newCandidates.length > 0) {
      await this.rideOfferRedisService.addOrderCandidates(
        orderId.toString(),
        mergedCandidates,
      );
      this.logger.debug(
        `Added ${newCandidates.length} new order candidates for order ${orderId}`,
      );
    }

    return mergedCandidates.map((d) => Number(d.driverId));
  }

  private applyScoring(
    pickupLocation: Point,
    drivers: DriverRedisSnapshot[],
    scoring?: DispatchConfig['scoring'],
  ): (DriverRedisSnapshot & { score: number })[] {
    if (!scoring) return drivers.map((d) => ({ ...d, score: 0 }));

    const now = Date.now();

    // helper transforms
    const invDist = (m: number, k: number) => 1 / (1 + m / Math.max(k, 1)); // k≈1000m: 0–1, closer→higher
    const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

    const rated = drivers.map((driver) => {
      const distM = calculateHaversineDistance(driver.location, pickupLocation); // meters
      const rating = driver.rating ?? 50; // assume 0–100
      const totalOrders =
        driver.acceptedOrdersCount + driver.rejectedOrdersCount;
      const cancelRate =
        totalOrders > 0 ? driver.rejectedOrdersCount / totalOrders : 0; // 0–1
      const idleMin = Math.max(
        0,
        (now - new Date(driver.idleStart).getTime()) / 60000,
      );

      // Normalize features to ~0–1 so weights are comparable
      const distScore = invDist(distM, 1000); // closer → higher
      const ratingScore = clamp01(rating / 100); // 0–1
      const idleScore = clamp01(idleMin / 30); // capped, longer idle → higher
      const cancelScore = 1 - clamp01(cancelRate); // lower cancel → higher

      const score =
        (scoring.distanceWeight ?? 1) * distScore +
        (scoring.driverRatingWeight ?? 1) * ratingScore +
        (scoring.idleTimeWeight ?? 1) * idleScore +
        (scoring.cancelRateWeight ?? 1) * cancelScore;

      Logger.log(
        `Driver ${driver.id} | dist=${distM.toFixed(0)}m (s=${distScore.toFixed(2)}), ` +
          `rating=${rating} (s=${ratingScore.toFixed(2)}), idle=${idleMin.toFixed(1)}m (s=${idleScore.toFixed(2)}), ` +
          `cancel=${(cancelRate * 100).toFixed(0)}% (s=${cancelScore.toFixed(2)}) → score=${score.toFixed(3)}`,
      );

      return { ...driver, score };
    });

    let scored = rated
      .filter((d) => !scoring.threshold || d.score >= scoring.threshold)
      .sort((a, b) => b.score - a.score);

    if (scoring.topN) scored = scored.slice(0, scoring.topN);
    return scored;
  }

  private applyRadiusExpansion(
    drivers: (DriverRedisSnapshot & { score: number })[],
    _radius: RadiusExpansionConfig,
    effectiveRadiusMeters: number,
    pickupLocation: Point,
  ): (DriverRedisSnapshot & { score: number })[] {
    return drivers
      .filter(
        (d) =>
          calculateHaversineDistance(d.location, pickupLocation) <=
          effectiveRadiusMeters,
      )
      .sort((a, b) => b.score - a.score);
  }
}
