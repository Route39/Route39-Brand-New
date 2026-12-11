import { HttpService } from '@nestjs/axios';
import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  ActiveOrderCommonRedisService,
  ActiveOrderRedisSnapshot,
  DriverDeductTransactionType,
  DriverEventType,
  RideOfferRedisService,
  DriverRedisSnapshot,
  SharedOrderService,
  TaxiServiceRedisService,
  OrderCancelReasonEntity,
  PubSubService,
  AnnouncementUserType,
  PaymentMethodInput,
  PaymentMode,
  FleetEntity,
  PaymentPayoutData,
  DriverRechargeTransactionType,
  ChatMessageRedisSnapshot,
  PlaceDTO,
  RideOfferRedisSnapshot,
  PricingMode,
  FixedCostDTO,
  RangeCostDTO,
  GatewayLinkMethod,
  RiderOrderUpdateType,
  RiderEphemeralMessageType,
  DriverEphemeralMessageType,
} from '@ridy/database';
import { OrderStatus } from '@ridy/database';
import { PaymentStatus } from '@ridy/database';
import { ProviderRechargeTransactionType } from '@ridy/database';
import { RequestActivityType } from '@ridy/database';
import { RiderDeductTransactionType } from '@ridy/database';
import { TransactionAction } from '@ridy/database';
import { TransactionStatus } from '@ridy/database';
import { FeedbackEntity } from '@ridy/database';
import { PaymentEntity } from '@ridy/database';
import { RequestActivityEntity } from '@ridy/database';
import { TaxiOrderEntity } from '@ridy/database';
import { DriverNotificationService } from '@ridy/database';
import { SharedDriverService } from '@ridy/database';
import { SharedProviderService } from '@ridy/database';
import { SharedRiderService } from '@ridy/database';
import { ForbiddenError } from '@nestjs/apollo';
import { firstValueFrom } from 'rxjs';
import { In, Repository } from 'typeorm';

import { SubmitFeedbackInput } from './dto/submit-feedback.input';
import { SharedCustomerWalletService } from '@ridy/database';
import { DriverRedisService } from '@ridy/database';
import { ActiveOrderDTO } from './dto/active-order.dto';
import { RiderRedisService } from '@ridy/database';
import { DispatchService } from '../dispatcher';
import { PastOrderDTO } from './dto/past-order.dto';
import { OrderCancelReasonDTO } from './dto/cancel-reason.dto';
import {
  IntentResultToTopUpWalletStatus,
  TopUpWalletResponse,
  TopUpWalletStatus,
} from '../wallet/dto/top-up-wallet.input';
import { WalletService } from '../wallet/wallet.service';
import { RazorpayService } from '@ridy/database';

@Injectable()
export class RiderOrderService {
  private readonly logger = new Logger(RiderOrderService.name);

  constructor(
    @InjectRepository(TaxiOrderEntity)
    private orderRepository: Repository<TaxiOrderEntity>,
    @InjectRepository(RequestActivityEntity)
    private activityRepository: Repository<RequestActivityEntity>,
    @InjectRepository(FeedbackEntity)
    private feedbackRepository: Repository<FeedbackEntity>,
    @InjectRepository(OrderCancelReasonEntity)
    private cancelReasonRepository: Repository<OrderCancelReasonEntity>,
    @InjectRepository(PaymentEntity)
    private paymentRepo: Repository<PaymentEntity>,
    @InjectRepository(FleetEntity)
    private fleetRepo: Repository<FleetEntity>,
    private riderService: SharedRiderService,
    private driverService: SharedDriverService,
    private rideOfferRedisService: RideOfferRedisService,
    private activeOrderRedisService: ActiveOrderCommonRedisService,
    private driverRedisService: DriverRedisService,
    private riderRedisService: RiderRedisService,
    private providerService: SharedProviderService,
    private sharedOrderService: SharedOrderService,
    private readonly serviceRedisService: TaxiServiceRedisService,
    private driverNotificationService: DriverNotificationService,
    private readonly pubsub: PubSubService,
    private readonly dispatchService: DispatchService,
    private httpService: HttpService,
    private readonly customerWalletService: SharedCustomerWalletService,
    private walletService: WalletService,
    private razorpayService: RazorpayService,
  ) {}

  async initiateCall(input: {
    orderId: number;
    riderId: number;
  }): Promise<boolean> {
    const orderEntity = await this.orderRepository.findOne({
      where: { id: input.orderId, riderId: input.riderId },
      relations: { driver: true },
    });
    if (!orderEntity || !orderEntity.driver) {
      throw new ForbiddenError('ORDER_OR_DRIVER_NOT_FOUND');
    }
    const rider = await this.riderService.repo.findOne({
      where: { id: input.riderId },
    });
    if (!rider) {
      throw new ForbiddenError('RIDER_NOT_FOUND');
    }
    const exotelSid = process.env.EXOTEL_SID;
    const exotelApiKey = process.env.EXOTEL_API_KEY;
    const exotelApiToken = process.env.EXOTEL_API_TOKEN;
    const exotelSubdomain = process.env.EXOTEL_SUBDOMAIN;
    const exoPhone = process.env.EXOTEL_EXOPHONE;
    if (!exotelSid || !exotelApiKey || !exotelApiToken || !exotelSubdomain) {
      throw new ForbiddenError('EXOTEL_NOT_CONFIGURED');
    }
    const url = `https://${exotelApiKey}:${exotelApiToken}@${exotelSubdomain}/v1/Accounts/${exotelSid}/Calls/connect.json`;
    const params = new URLSearchParams();
    params.append('From', rider.mobileNumber);
    params.append('To', orderEntity.driver.mobileNumber);
    if (exoPhone) {
      params.append('CallerId', exoPhone);
    }
    try {
      const exotelResponse = await firstValueFrom(
        this.httpService.post(url, params.toString(), {
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        }),
      );
      this.logger.log(`Exotel call response: ${JSON.stringify(exotelResponse.data)}`);
    } catch (error) {
      this.logger.error(`Exotel call failed: ${error?.response?.data ? JSON.stringify(error.response.data) : error.message}`);
      throw error;
    }
    return true;
  }
  async cancelOrder(input: {
    orderId: number;
    reasonId?: number;
    reason?: string;
  }): Promise<void> {
    const rideOffer = await this.rideOfferRedisService.getRideOfferMetadata(
      input.orderId.toString(),
    );
    if (rideOffer != null) {
      // Update database status BEFORE cleaning up Redis
      await this.orderRepository.update(input.orderId, {
        status: OrderStatus.RiderCanceled,
        cancelReasonId: input.reasonId,
        cancelReasonNote: input.reason,
      });
      await this.activityRepository.insert({
        requestId: input.orderId,
        type: RequestActivityType.CanceledByRider,
      });
      await this.rideOfferRedisService.rideOfferExpired({
        orderId: input.orderId.toString(),
      });
      this.dispatchService.expireOrder(input.orderId);
      for (const driverId of rideOffer.offeredToDriverIds || []) {
        this.pubsub.publish(
          'driver.event',
          {
            driverId: parseInt(driverId),
          },
          {
            type: DriverEventType.RideOfferRevoked,
            orderId: parseInt(rideOffer.id),
            driverId: parseInt(driverId),
          },
        );
      }
    } else {
      const activeOrder = await this.activeOrderRedisService.getActiveOrder(
        input.orderId.toString(),
      );
      if (activeOrder == null) {
        return;
      }
      const service = await this.serviceRedisService.getTaxiServiceById(
        activeOrder.serviceId,
      );
      const driver = await this.driverRedisService.getOnlineDriverMetaData(
        activeOrder.driverId,
      );
      const payments = await this.paymentRepo.find({
        where: {
          userType: 'rider',
          userId: activeOrder.riderId.toString(),
          status: PaymentStatus.Authorized,
          orderNumber: activeOrder.id.toString(),
        },
        order: { amount: 'DESC' },
      });
      if (service!.cancelationTotalFee > 0) {
        const riderCredit =
          await this.customerWalletService.getRiderCreditInCurrency(
            parseInt(activeOrder.riderId),
            activeOrder.currency,
          );
        if (riderCredit < service!.cancelationTotalFee) {
          if (payments.length === 0 || !payments[0]?.transactionNumber) {
            Logger.warn(
              `No authorized payment found to capture cancellation fee for order ${activeOrder.id}, skipping fee capture.`,
            );
          } else {
            await firstValueFrom(
              this.httpService.get<{ status: 'OK' | 'FAILED' }>(
                `${process.env.GATEWAY_SERVER_URL}/capture?id=${payments[0].transactionNumber}&amount=${service!.cancelationTotalFee}`,
              ),
            );
          }
        }
        await Promise.all([
          this.customerWalletService.rechargeWallet({
            action: TransactionAction.Deduct,
            deductType: RiderDeductTransactionType.OrderFee,
            amount: -service!.cancelationTotalFee,
            currency: activeOrder.currency,
            riderId: parseInt(activeOrder.riderId),
            status: TransactionStatus.Done,
          }),
          await this.driverService.rechargeWallet({
            action: TransactionAction.Deduct,
            deductType: DriverDeductTransactionType.Commission,
            amount: service!.cancelationFeeDriverShare,
            currency: activeOrder.currency,
            driverId: parseInt(activeOrder.driverId),
            status: TransactionStatus.Done,
          }),
          this.providerService.rechargeWallet({
            action: TransactionAction.Recharge,
            rechargeType: ProviderRechargeTransactionType.Commission,
            amount:
              service!.cancelationTotalFee - service!.cancelationFeeDriverShare,
            currency: activeOrder.currency,
          }),
        ]);
      }
      for (const payment of payments) {
        await firstValueFrom(
          this.httpService.get<{ status: 'OK' | 'FAILED' }>(
            `${process.env.GATEWAY_SERVER_URL}/cancel_preauth?id=${payment.transactionNumber}`,
          ),
        );
      }
      await this.sharedOrderService.saveActiveOrderToDisk(activeOrder, {
        status: OrderStatus.RiderCanceled,
        finishTimestamp: new Date(),
        costAfterCoupon: 0,
        cancelReasonId: input.reasonId,
        cancelReasonNote: input.reason,
      });
      await this.activeOrderRedisService.deleteOrder(activeOrder.id);
      try {
        await this.driverRedisService.createEphemeralMessage(activeOrder.driverId, {
          messageId: `rider-canceled-${activeOrder.id}`,
          type: DriverEphemeralMessageType.RiderCanceled,
          orderId: parseInt(activeOrder.id),
          serviceImageUrl: activeOrder.serviceImageAddress,
          serviceName: activeOrder.serviceName,
          riderFullName: activeOrder.riderFirstName ?? null,
          riderProfileUrl: activeOrder.riderAvatarUrl ?? null,
          amount: null,
          createdAt: new Date(),
          expiresAt: new Date(Date.now() + 60 * 60 * 1000),
        });
      } catch (e) {
        Logger.warn(`Could not create RiderCanceled message for order ${activeOrder.id}: ${e}`);
      }
      this.driverNotificationService.canceled(driver?.fcmTokens?.[0]);
      this.pubsub.publish(
        'driver.event',
        {
          driverId: parseInt(activeOrder.driverId),
        },
        {
          type: DriverEventType.ActiveOrderCompleted,
          driverId: parseInt(activeOrder.driverId),
          orderId: parseInt(activeOrder.id),
        },
      );
      this.activityRepository.insert({
        requestId: parseInt(activeOrder.id),
        type: RequestActivityType.CanceledByRider,
      });
    }
  }

  async submitReview(
    riderId: number,
    review: SubmitFeedbackInput,
  ): Promise<TaxiOrderEntity> {
    let order = await this.orderRepository.findOneByOrFail({
      id: review.requestId,
    });
    if (order.riderId != riderId) {
      throw new ForbiddenError('Not Allowed');
    }

    // Only allow review if order has completed payment flow
    // This prevents bypassing commission deduction by submitting review while in WaitingForPostPay
    const validStatusesForReview = [
      OrderStatus.Finished,
      OrderStatus.WaitingForReview,
    ];
    if (!validStatusesForReview.includes(order.status)) {
      throw new ForbiddenError(
        'Cannot review order until payment is completed',
      );
    }

    const previousReview = await this.feedbackRepository.findOne({
      where: { requestId: order.id },
      relations: {
        parameters: true,
      },
    });
    if (previousReview != null) {
      // Remove related parameter associations first to avoid FK constraint errors,
      // then delete the feedback record.
      if (
        Array.isArray(previousReview.parameters) &&
        previousReview.parameters.length > 0
      ) {
        const paramIds = previousReview.parameters.map((p: any) => p.id);
        await this.feedbackRepository
          .createQueryBuilder()
          .relation(FeedbackEntity, 'parameters')
          .of(previousReview.id)
          .remove(paramIds);
      }
      await this.feedbackRepository.delete(previousReview.id);
    }
    review.score = review.score > 5 ? review.score : review.score * 20;
    await this.feedbackRepository.save({
      ...review,
      driverId: order.driverId,
      requestId: order.id,
      parameters: (review.parameterIds ?? []).map((id) => ({ id })),
    });
    this.activityRepository.insert({
      requestId: order.id,
      type: RequestActivityType.Reviewed,
    });
    const reviews = await this.feedbackRepository.find({
      where: { driverId: order.driverId },
    });
    const averageRating = Math.round(
      reviews.reduce((total, next) => total + next.score, 0) / reviews.length,
    );
    await this.driverService.setRating(
      order.driverId!,
      averageRating,
      reviews.length,
    );
    if (review.addToFavorite == true) {
      await this.riderService.addDriverToFavoriteList({
        riderId,
        driverId: order.driverId!,
      });
    }
    // Only update status to Finished if not already Finished
    if (order.status !== OrderStatus.Finished) {
      await this.orderRepository.update(order.id, {
        status: OrderStatus.Finished,
      });
    }
    order = await this.orderRepository.findOneByOrFail({
      id: review.requestId,
    });
    return order;
  }

  async getActiveOrders(riderId: number): Promise<ActiveOrderDTO[]> {
    Logger.debug(
      `getActiveOrders called for riderId=${riderId}`,
      'RiderOrderService',
    );
    const riderMetaData = await this.riderRedisService.getOnlineRider(
      riderId.toString(),
    );
    Logger.debug(
      `riderMetaData ${riderMetaData ? 'found' : 'not found'} for riderId=${riderId}`,
      'RiderOrderService',
    );

    if (
      !riderMetaData ||
      !Array.isArray(riderMetaData.activeOrderIds) ||
      riderMetaData.activeOrderIds.length === 0
    ) {
      Logger.debug(
        `No activeOrderIds for riderId=${riderId}`,
        'RiderOrderService',
      );
      return [];
    }

    const orderIds = [...new Set(riderMetaData.activeOrderIds)];
    Logger.debug(
      `Active orderIds for riderId=${riderId}: ${JSON.stringify(orderIds)}`,
      'RiderOrderService',
    );

    // Fetch both sources
    const fetchSources = () =>
      Promise.all([
        this.activeOrderRedisService.getActiveOrders(orderIds),
        this.rideOfferRedisService.getRideOffers(
          orderIds.map((id) => id.toString()),
        ),
      ]);
    // Scheduled (Booked) orders are only written to Redis when their delayed
    // dispatch job fires (shortly before pickup), so they are not in Redis yet.
    // Load them from the database so they show up in the rider's Scheduled tab.
    const bookedOrders = await this.orderRepository.find({
      where: {
        id: In(orderIds.map((id) => parseInt(id))),
        riderId,
        status: OrderStatus.Booked,
      },
      relations: {
        service: { media: true },
        options: true,
        paymentGateway: { media: true },
        savedPaymentMethod: true,
      },
    });
    const bookedById = new Map(bookedOrders.map((o) => [o.id.toString(), o]));
    // Booked orders are expected to be missing from Redis, so don't wait on them.
    const awaitedIds = orderIds.filter((id) => !bookedById.has(id));

    // A just-created order may not be in Redis yet (dispatch job runs
    // async), so retry briefly before treating it as missing.
    let [activeOrders, rideOffers] = await fetchSources();
    for (let attempt = 0; attempt < 4; attempt++) {
      const found = new Set([
        ...activeOrders.map((o) => o.id),
        ...rideOffers.map((o) => o.id),
      ]);
      if (awaitedIds.every((id) => found.has(id))) break;
      await new Promise((r) => setTimeout(r, 500));
      [activeOrders, rideOffers] = await fetchSources();
    }
    Logger.debug(
      `Fetched activeOrders=${activeOrders?.length ?? 0}, rideOffers=${rideOffers?.length ?? 0} for riderId=${riderId}`,
      'RiderOrderService',
    );

    // Build quick lookup maps
    const activeById = new Map(activeOrders.map((o) => [o.id, o]));
    const offerById = new Map(rideOffers.map((o) => [o.id, o]));

    // Build results in the rider's order sequence
    const results: ActiveOrderDTO[] = [];
    for (const orderId of orderIds) {
      const activeOrder = activeById.get(orderId);
      const rideOffer = offerById.get(orderId);

      const bookedOrder = bookedById.get(orderId);

      if (!activeOrder && !rideOffer && bookedOrder) {
        // Scheduled ride that has not been dispatched yet (not in Redis).
        results.push(this.buildBookedOrderDTO(bookedOrder));
        continue;
      }

      if (!activeOrder && !rideOffer) {
        // Order might have been completed/canceled between reads; skip gracefully
        Logger.debug(
          `Order ${orderId} not found in activeOrders or rideOffers, skipping`,
          'RiderOrderService',
        );
        continue;
      }

      let dto: ActiveOrderDTO;

      if (activeOrder) {
        // Get driver meta if we have a driverId
        const driver =
          activeOrder.driverId != null
            ? await this.driverRedisService.getOnlineDriverMetaData(
                activeOrder.driverId,
              )
            : undefined;

        Logger.debug(
          `Processing activeOrder=${orderId}, driverId=${activeOrder.driverId ?? 'none'}, driverLoaded=${!!driver}`,
          'RiderOrderService',
        );

        dto = this.buildActiveOrderDTO(activeOrder, driver!);
      } else if (rideOffer) {
        dto = this.buildRideOfferDTO(rideOffer);
      }

      results.push(dto!);
    }

    Logger.debug(
      `Returning ${results.length} active orders for riderId=${riderId}`,
      'RiderOrderService',
    );
    return results;
  }

  buildActiveOrderDTO(
    order: ActiveOrderRedisSnapshot,
    driver?: DriverRedisSnapshot,
  ): ActiveOrderDTO {
    const chatMessages = Array.isArray(order?.chatMessages)
      ? order.chatMessages
      : [];
    const waypoints = Array.isArray(order?.waypoints) ? order.waypoints : [];
    const currentLegIndex = order.currentLegIndex ?? 0;

    // Choose directions based on status with fallbacks
    const status = order?.status ?? OrderStatus.Requested;
    const driverDirections = order?.driverDirections ?? [];
    const tripDirections = Array.isArray(order?.tripDirections)
      ? order.tripDirections
      : [];
    const directions = [
      OrderStatus.DriverAccepted,
      OrderStatus.Arrived,
    ].includes(status)
      ? driverDirections.length
        ? driverDirections
        : tripDirections
      : tripDirections.length
        ? tripDirections
        : driverDirections;

    // Compute next destination safely
    const nextPlace =
      waypoints[currentLegIndex] ?? waypoints[waypoints.length - 1] ?? null;

    const unreadMessagesCount = chatMessages.filter(
      (msg: any) => msg?.isFromDriver && msg?.seenByRiderAt == null,
    ).length;

    const dto: ActiveOrderDTO = {
      id: parseInt(order.id),
      driver:
        driver == null
          ? null
          : {
              fullName: driver?.firstName,
              rating: driver?.rating ?? 0,
              mobileNumber: driver?.mobileNumber ?? '0',
              location: driver?.location ?? undefined,
              profileImageUrl: driver?.avatarImageAddress ?? '',
              vehicleColor: driver?.vehicleColor ?? undefined,
              vehicleName: driver?.vehicleName ?? undefined,
              vehiclePlate: driver?.vehiclePlate ?? undefined,
            },
      type: order?.type,
      status,
      waitMinutes: order?.waitMinutes ?? 0,
      serviceName: order?.serviceName ?? '',
      serviceImageAddress: order?.serviceImageAddress ?? '',
      chatMessages: chatMessages.map((msg: ChatMessageRedisSnapshot) => ({
        createdAt:
          msg?.createdAt != null ? new Date(msg.createdAt) : new Date(),
        isFromMe: msg?.isFromDriver === false,
        seenAt: msg?.seenByDriverAt,
        message: msg?.content ?? '',
      })),
      estimatedDistance: order?.estimatedDistance ?? 0,
      estimatedDuration: order?.estimatedDuration ?? 0,
      options: Array.isArray(order?.options) ? order.options : [],
      createdAt: order?.createdAt,
      scheduledAt: order?.scheduledAt,
      pickupEta: order?.pickupEta,
      dropoffEta: order?.dropoffEta,
      waypoints,
      paymentMethod: order?.paymentMethod?.mode === PaymentMode.PaymentGateway
        ? { ...order.paymentMethod, name: order.paymentMethod.name ?? 'Unknown', linkMethod: order.paymentMethod.linkMethod ?? GatewayLinkMethod.none }
        : order?.paymentMethod?.mode === PaymentMode.SavedPaymentMethod
        ? { ...order.paymentMethod, name: order.paymentMethod.name ?? 'Unknown' }
        : order?.paymentMethod,
      totalCost: (order?.costEstimateForRider ?? 0) + (order?.waitingChargeAmount ?? 0),
      paymentGatewayFeePercent: order?.paymentGatewayFeePercent ?? 0,
      waitingChargeAmount: order?.waitingChargeAmount ?? 0,
      costResult:
        order?.pricingMode === PricingMode.RANGE &&
        order?.costMin != null &&
        order?.costMax != null
          ? {
              cost: order.costEstimateForRider ?? 0,
              min: order.costMin,
              max: order.costMax,
              mode: PricingMode.RANGE,
              rangePolicy: order.rangePolicy!,
            }
          : {
              cost: order?.costEstimateForRider ?? 0,
              mode: PricingMode.FIXED,
            },
      currency: order?.currency ?? '',
      directions,
      nextDestination: nextPlace,
      unreadMessagesCount,
      pickupOtp: order?.pickupOtp,
    };

    return dto;
  }

  buildRideOfferDTO(offer: RideOfferRedisSnapshot): ActiveOrderDTO {
    const waypoints = Array.isArray(offer?.waypoints) ? offer.waypoints : [];

    const dto: ActiveOrderDTO = {
      id: parseInt(offer.id),
      driver: undefined, // No driver assigned yet for ride offers
      type: offer?.type,
      status: offer?.status,
      waitMinutes: 0,
      serviceName: offer?.serviceName ?? '',
      serviceImageAddress: offer?.serviceImageAddress ?? '',
      chatMessages: [], // No chat messages for ride offers
      estimatedDistance: offer?.estimatedDistance ?? 0,
      estimatedDuration: offer?.estimatedDuration ?? 0,
      options: Array.isArray(offer?.options) ? offer.options : [],
      createdAt: offer?.createdAt,
      scheduledAt: offer?.scheduledAt,
      pickupEta: undefined,
      dropoffEta: undefined,
      waypoints,
      paymentMethod: offer?.paymentMethod?.mode === PaymentMode.PaymentGateway
        ? { ...offer.paymentMethod, name: offer.paymentMethod.name ?? 'Unknown', linkMethod: offer.paymentMethod.linkMethod ?? GatewayLinkMethod.none }
        : offer?.paymentMethod?.mode === PaymentMode.SavedPaymentMethod
        ? { ...offer.paymentMethod, name: offer.paymentMethod.name ?? 'Unknown' }
        : offer?.paymentMethod,
      totalCost: offer?.costEstimateForRider ?? 0,
      paymentGatewayFeePercent: offer?.paymentGatewayFeePercent ?? 0,
      costResult:
        offer?.pricingMode === PricingMode.RANGE &&
        offer?.costMin != null &&
        offer?.costMax != null
          ? {
              cost: offer.costEstimateForRider ?? 0,
              min: offer.costMin,
              max: offer.costMax,
              mode: PricingMode.RANGE,
              rangePolicy: offer.rangePolicy!,
            }
          : {
              cost: offer?.costEstimateForRider ?? 0,
              mode: PricingMode.FIXED,
            },
      currency: offer?.currency ?? '',
      directions: Array.isArray(offer?.tripDirections)
        ? offer.tripDirections
        : [],
      nextDestination: waypoints[0] ?? null,
      unreadMessagesCount: 0,
    };

    return dto;
  }

  // Builds the rider-facing DTO for a scheduled (Booked) order straight from
  // the database, for the window before its dispatch job creates a ride offer.
  buildBookedOrderDTO(order: TaxiOrderEntity): ActiveOrderDTO {
    const waypoints = order.waypoints();
    const costEstimateForRider =
      order.costAfterCoupon +
      order.gstAmount +
      order.platformFeeAmount +
      order.paymentGatewayFeeAmount;
    return {
      id: order.id,
      driver: undefined,
      type: order.type,
      status: order.status,
      waitMinutes: order.waitMinutes ?? 0,
      serviceName: order.service?.name ?? '',
      serviceImageAddress: order.service?.media?.address ?? '',
      chatMessages: [],
      estimatedDistance: order.distanceBest ?? 0,
      estimatedDuration: order.durationBest ?? 0,
      options: Array.isArray(order.options) ? order.options : [],
      createdAt: order.createdOn,
      scheduledAt: order.expectedTimestamp,
      pickupEta: undefined,
      dropoffEta: undefined,
      waypoints,
      paymentMethod: order.paymentMethod(),
      totalCost: costEstimateForRider,
      paymentGatewayFeePercent: order.service?.paymentGatewayFee ?? 0,
      costResult:
        order.pricingMode === PricingMode.RANGE &&
        order.costMin != null &&
        order.costMax != null
          ? {
              cost: costEstimateForRider,
              min: order.costMin,
              max: order.costMax,
              mode: PricingMode.RANGE,
              rangePolicy: order.rangePolicy!,
            }
          : {
              cost: costEstimateForRider,
              mode: PricingMode.FIXED,
            },
      currency: order.currency ?? '',
      directions: Array.isArray(order.directions) ? order.directions : [],
      nextDestination: waypoints[0] ?? undefined,
      unreadMessagesCount: 0,
    };
  }

  async updateOrderWaitTime(
    orderId: number,
    waitTime: number,
  ): Promise<ActiveOrderRedisSnapshot> {
    const updatedOrder = await this.activeOrderRedisService.updateOrderWaitTime(
      orderId.toString(),
      waitTime,
    );
    const driver = await this.driverRedisService.getOnlineDriverMetaData(
      updatedOrder.driverId,
    );
    this.pubsub.publish(
      'driver.event',
      {
        driverId: parseInt(updatedOrder.driverId!),
      },
      {
        type: DriverEventType.ActiveOrderUpdated,
        orderId: parseInt(updatedOrder.id),
        driverId: parseInt(updatedOrder.driverId!),
        status: updatedOrder.status,
        waitTime: updatedOrder.waitMinutes,
        totalCost: updatedOrder.costEstimateForDriver,
      },
    );
    if (driver?.fcmTokens != null && driver?.fcmTokens?.length > 0) {
      this.driverNotificationService.message(
        driver?.fcmTokens?.[0] ?? '',
        `Wait time updated to ${updatedOrder.waitMinutes} minutes for order #${updatedOrder.id}`,
      );
    }
    return updatedOrder;
  }

  async applyCoupon(
    orderId: number,
    couponCode: string,
  ): Promise<ActiveOrderRedisSnapshot> {
    const orderMetadata = await this.activeOrderRedisService.getActiveOrder(
      orderId.toString(),
    );
    if (couponCode.trim().toUpperCase() !== 'FIRSTRIDE') {
      throw new ForbiddenError('INVALID_COUPON_CODE');
    }
    const orderEntity = await this.orderRepository.findOneByOrFail({
      id: orderId,
    });
    const previousRideCount = await this.orderRepository.count({
      where: {
        riderId: orderEntity.riderId,
        status: OrderStatus.Finished,
      },
    });
    if (previousRideCount > 0) {
      throw new ForbiddenError('COUPON_ONLY_VALID_FOR_FIRST_RIDE');
    }
    const discountAmount = 100;
    const newCost = Math.max(0, orderEntity.costBest - discountAmount);
    await this.orderRepository.update(orderId, {
      costAfterCoupon: newCost,
    });
    const updatedMetadata = await this.activeOrderRedisService.getActiveOrder(
      orderId.toString(),
    );
    return updatedMetadata ?? orderMetadata;
  }

  async getPastOrders(riderId: number): Promise<PastOrderDTO[]> {
    const orders = await this.orderRepository.find({
      order: { id: 'DESC' },
      where: {
        riderId,
        status: In([
          OrderStatus.Finished,
          OrderStatus.DriverCanceled,
          OrderStatus.RiderCanceled,
          OrderStatus.Expired,
          OrderStatus.NotFound,
          OrderStatus.NoCloseFound,
        ]),
      },
      take: 10,
      relations: {
        service: true,
        savedPaymentMethod: true,
        paymentGateway: true,
        driver: {
          car: true,
          carColor: true,
        },
      },
    });
    return orders.map((order) => {
      const pastOrder: PastOrderDTO = {
        id: order.id,
        driver:
          order.driver == null
            ? null
            : {
                id: order.driver!.id,
                fullName: order.driver?.firstName ?? null,
                mobileNumber: order.driver?.mobileNumber || '0',
                vehiclePlate: order.driver?.carPlate || '-',
                vehicleColor: order.driver?.carColor?.name || '-',
                vehicleName: order.driver?.car?.name || '-',
                rating: order.driver?.rating || 0,
              },
        status: order.status,
        waitMinutes: order.waitMinutes,
        serviceName: order.service?.name ?? '-',
        serviceImageAddress: order.service?.media?.address ?? '-',        type: order.type,
        currency: order.currency,
        createdAt: order.createdOn,
        estimatedDistance: order.distanceBest,
        estimatedDuration: order.durationBest,
        options: order.options ?? [],
        waypoints: order.waypoints(),
        totalCost: order.totalCost ?? order.costAfterCoupon,
        couponDiscount: order.costBest - order.costAfterCoupon,
        directions: order.directions ?? [],
        paymentMethod: order.paymentMethod(),
      };
      return pastOrder;
    });
  }

  async getCancelReasons(): Promise<OrderCancelReasonDTO[]> {
    const reasons = await this.cancelReasonRepository.find({
      where: { isEnabled: true, userType: AnnouncementUserType.Rider },
    });
    return reasons.map((reason) => ({
      id: reason.id,
      title: reason.title,
    }));
  }

  async payForRide(input: {
    orderId: number;
    paymentMethod: PaymentMethodInput;
  }): Promise<TopUpWalletResponse> {
    const activeOrder = await this.activeOrderRedisService.getActiveOrder(
  input.orderId.toString(),
);

if (activeOrder == null) {
  throw new ForbiddenError('ACTIVE_ORDER_NOT_FOUND');
}

const waitingChargeAmount = activeOrder.waitingChargeAmount ?? 0;

const finalPaymentAmount =
  activeOrder.costEstimateForRider +
  waitingChargeAmount -
  activeOrder.totalPaid;

this.logger.log(
  `[PAY-RIDE] order=${activeOrder.id} ` +
    `costEstimateForRider=${activeOrder.costEstimateForRider} ` +
    `waitingChargeAmount=${waitingChargeAmount} ` +
    `totalPaid=${activeOrder.totalPaid} ` +
    `finalPaymentAmount=${finalPaymentAmount}`,
);

const driver = await this.driverRedisService.getOnlineDriverMetaData(
  activeOrder.driverId,
);
    const rider = await this.riderRedisService.getOnlineRider(
      activeOrder.riderId,
    );
    let amountToApplyRiderWallet = 0;
    /// <summary>
    /// Calculate the total platform shares. Fleet and Provider together.
    /// </summary>
    let totalPlatformShare =
      activeOrder.costEstimateForRider - activeOrder.costEstimateForDriver;
    let amountToTopUpPlatformWallet =
      activeOrder.costEstimateForRider - activeOrder.costEstimateForDriver;
    let amountToTopUpFleetWallet = 0;
    if (activeOrder.fleetId) {
      const fleet = await this.fleetRepo.findOneByOrFail({
        id: parseInt(activeOrder.fleetId),
      });
      amountToTopUpFleetWallet =
        amountToTopUpPlatformWallet * (fleet.commissionSharePercent / 100) +
        fleet.commissionShareFlat;
      amountToTopUpPlatformWallet -= amountToTopUpFleetWallet;
    }
    switch (input.paymentMethod.mode) {
      case PaymentMode.Cash: {
        if ((driver?.walletCredit ?? 0) < totalPlatformShare) {
          throw new ForbiddenError(
            'Driver does not have enough credit to settle the ride with cash payment.',
          );
        }
        await this.driverService.rechargeWallet({
          action: TransactionAction.Deduct,
          deductType: DriverDeductTransactionType.Commission,
          amount: -totalPlatformShare,
          requestId: parseInt(activeOrder.id),
          status: TransactionStatus.Done,
          currency: activeOrder.currency,
          driverId: parseInt(activeOrder.driverId),
        });
        await this.finishOrderWithReview(activeOrder);
        return {
          status: TopUpWalletStatus.OK,
        };
      }
      case PaymentMode.Wallet: {
        amountToApplyRiderWallet =
          activeOrder.costEstimateForRider - activeOrder.totalPaid;
        if ((rider?.walletCredit ?? 0) < amountToApplyRiderWallet) {
          throw new ForbiddenError(
            'Rider does not have enough credit to settle the ride with wallet payment.',
          );
        }
        await this.customerWalletService.rechargeWallet({
          amount: -activeOrder.costEstimateForRider,
          currency: activeOrder.currency,
          riderId: parseInt(activeOrder.riderId),
          action: TransactionAction.Deduct,
          deductType: RiderDeductTransactionType.OrderFee,
          status: TransactionStatus.Done,
        });
        await this.driverService.rechargeWallet({
          action: TransactionAction.Recharge,
          rechargeType: DriverRechargeTransactionType.OrderFee,
          amount: activeOrder.costEstimateForDriver,
          requestId: parseInt(activeOrder.id),
          status: TransactionStatus.Done,
          currency: activeOrder.currency,
          driverId: parseInt(activeOrder.driverId),
        });
        await this.finishOrderWithReview(activeOrder);
        return {
          status: TopUpWalletStatus.OK,
        };
      }
      case PaymentMode.PaymentGateway: {
        const gateway = await this.walletService.gatewayRepo.findOneByOrFail({
          id: input.paymentMethod.id!,
        });
        const driverDefaultPayoutMethod =
          await this.driverService.driverRepo.findOneOrFail({
            where: { id: parseInt(driver!.id) },
            relations: {
              defaultPayoutAccount: {
                payoutMethod: true,
              },
            },
          });
        let payoutData: PaymentPayoutData | null = null;
        if (
          gateway.type.toString() ==
            driverDefaultPayoutMethod.defaultPayoutAccount?.payoutMethod?.type?.toString() &&
          gateway.privateKey ==
            driverDefaultPayoutMethod.defaultPayoutAccount.payoutMethod
              .privateKey &&
          driverDefaultPayoutMethod.defaultPayoutAccount.payoutMethod
            .isInstantPayoutEnabled
        ) {
          payoutData = {
            platformFee: totalPlatformShare,
            destinationAccount:
              driverDefaultPayoutMethod.defaultPayoutAccount.accountNumber!,
          };
        }
        const paymentLink = await this.walletService.getPaymentLink({
          paymentMode: PaymentMode.PaymentGateway,
          gatewayId: input.paymentMethod.id!,
          userId: parseInt(activeOrder.riderId),
          amount: finalPaymentAmount,
          currency: activeOrder.currency,
          payoutData: payoutData,
          orderNumber: activeOrder.id.toString(),
          shouldPreauth: activeOrder.status === OrderStatus.WaitingForPrePay,
        });
        return {
          status: IntentResultToTopUpWalletStatus(paymentLink.status),
          url: paymentLink.url,
        };
      }
      case PaymentMode.SavedPaymentMethod: {
        const gateway =
          await this.walletService.savedPaymentMethodRepo.findOneOrFail({
            where: { id: input.paymentMethod.id! },
            relations: {
              paymentGateway: true,
            },
          });
        const driverDefaultPayoutMethod =
          await this.driverService.driverRepo.findOneOrFail({
            where: { id: parseInt(driver!.id) },
            relations: {
              defaultPayoutAccount: {
                payoutMethod: true,
              },
            },
          });
        let payoutData: PaymentPayoutData | null = null;
        if (
          gateway.type.toString() ==
            driverDefaultPayoutMethod.defaultPayoutAccount?.payoutMethod?.type?.toString() &&
          gateway.paymentGateway?.privateKey ==
            driverDefaultPayoutMethod.defaultPayoutAccount.payoutMethod
              .privateKey &&
          driverDefaultPayoutMethod.defaultPayoutAccount.payoutMethod
            .isInstantPayoutEnabled
        ) {
          payoutData = {
            platformFee: totalPlatformShare,
            destinationAccount:
              driverDefaultPayoutMethod.defaultPayoutAccount.accountNumber!,
          };
        }
        const paymentLink = await this.walletService.getPaymentLink({
          paymentMode: PaymentMode.PaymentGateway,
          gatewayId: input.paymentMethod.id!,
          userId: parseInt(activeOrder.riderId),
          amount: finalPaymentAmount,
          currency: activeOrder.currency,
          payoutData: payoutData,
          orderNumber: activeOrder.id.toString(),
          shouldPreauth: activeOrder.status === OrderStatus.WaitingForPrePay,
        });
        return {
          status: IntentResultToTopUpWalletStatus(paymentLink.status),
          url: paymentLink.url,
        };
      }
    }
  }


  async setRideTip(input: {
    orderId: number;
    riderId: number;
    tip: number;
  }): Promise<boolean> {
    const activeOrder = await this.activeOrderRedisService.getActiveOrder(
      input.orderId.toString(),
    );
    if (activeOrder == null) {
      throw new ForbiddenError('ACTIVE_ORDER_NOT_FOUND');
    }
    if (parseInt(activeOrder.riderId) !== input.riderId) {
      throw new ForbiddenError('ORDER_NOT_BELONG_TO_RIDER');
    }
    const tip = Math.max(0, Math.round((input.tip ?? 0) * 100) / 100);
    await this.activeOrderRedisService.updateOrderStatus(activeOrder.id, {
      tipAmount: tip,
    });
    return true;
  }

  async createRazorpayRideOrder(input: {
    orderId: number;
    riderId: number;
    tip?: number;
  }): Promise<{
    orderId: string;
    amount: number;
    currency: string;
    keyId: string;
  }> {
    const activeOrder = await this.activeOrderRedisService.getActiveOrder(
      input.orderId.toString(),
    );

    if (activeOrder == null) {
      throw new ForbiddenError('ACTIVE_ORDER_NOT_FOUND');
    }

    if (parseInt(activeOrder.riderId) !== input.riderId) {
      throw new ForbiddenError('ORDER_NOT_BELONG_TO_RIDER');
    }

    const tip = Math.max(0, input.tip ?? 0);
    const waitingChargeAmount = activeOrder.waitingChargeAmount ?? 0;

const rideBalance =
  activeOrder.costEstimateForRider +
  waitingChargeAmount -
  activeOrder.totalPaid;

const gatewayFeeAmount =
  (rideBalance * (activeOrder.paymentGatewayFeePercent ?? 0)) / 100;

const amount = rideBalance + gatewayFeeAmount + tip;

this.logger.log(
  `[RAZORPAY] order=${activeOrder.id} ` +
    `costEstimateForRider=${activeOrder.costEstimateForRider} ` +
    `waitingChargeAmount=${waitingChargeAmount} ` +
    `totalPaid=${activeOrder.totalPaid} ` +
    `gatewayFeeAmount=${gatewayFeeAmount} ` +
    `tip=${tip} ` +
    `amount=${amount}`,
);

if (amount <= 0) {
  throw new BadRequestException('NO_PAYMENT_REQUIRED');
}

const existingPayment = await this.paymentRepo.findOne({
  where: {
    userType: 'rider',
    userId: input.riderId.toString(),
    orderNumber: activeOrder.id.toString(),
    status: PaymentStatus.Processing,
  },
  order: {
    id: 'DESC',
  },
});

if (
  existingPayment?.transactionNumber &&
  Math.abs(existingPayment.amount - amount) <= 0.01
) {
  return {
    orderId: existingPayment.transactionNumber,
    amount: existingPayment.amount,
    currency: existingPayment.currency,
    keyId: process.env.RAZORPAY_KEY_ID!,
  };
}

if (existingPayment) {
  await this.paymentRepo.update(existingPayment.id, {
    status: PaymentStatus.Failed,
  });
}

    const razorpayOrder = await this.razorpayService.createOrder(
      amount,
      activeOrder.currency,
      `ride_${activeOrder.id}`,
    );

    await this.paymentRepo.save({
      status: PaymentStatus.Processing,
      amount,
      tip,
      currency: activeOrder.currency,
      transactionNumber: razorpayOrder.id,
      externalReferenceNumber: null,
      orderNumber: activeOrder.id.toString(),
      userType: 'rider',
      userId: input.riderId.toString(),
      gatewayId: null,
      savedPaymentMethodId: null,
      returnUrl: process.env.RIDER_SERVER_URL
        ? `${process.env.RIDER_SERVER_URL}/payment_result`
        : '',
    });

    return {
      orderId: razorpayOrder.id,
      amount,
      currency: activeOrder.currency,
      keyId: process.env.RAZORPAY_KEY_ID!,
    };
  }

  async verifyRazorpayRidePayment(input: {
    orderId: number;
    riderId: number;
    razorpayOrderId: string;
    razorpayPaymentId: string;
    razorpaySignature: string;
  }): Promise<TopUpWalletStatus> {
    const paymentByRzp = await this.paymentRepo.findOne({
      where: { userType: 'rider', userId: input.riderId.toString(), transactionNumber: input.razorpayOrderId },
    });
    const activeOrder = await this.activeOrderRedisService.getActiveOrder(
      paymentByRzp?.orderNumber ?? input.orderId.toString(),
    );

    if (activeOrder == null) {
      throw new ForbiddenError('ACTIVE_ORDER_NOT_FOUND');
    }

    if (parseInt(activeOrder.riderId) !== input.riderId) {
      throw new ForbiddenError('ORDER_NOT_BELONG_TO_RIDER');
    }

    const payment = await this.paymentRepo.findOne({
      where: {
        userType: 'rider',
        userId: input.riderId.toString(),
        orderNumber: activeOrder.id.toString(),
        transactionNumber: input.razorpayOrderId,
      },
    });

    if (!payment) {
      throw new ForbiddenError('RAZORPAY_ORDER_NOT_FOUND');
    }

    if (payment.status === PaymentStatus.Success) {
      return TopUpWalletStatus.OK;
    }

    if (payment.status !== PaymentStatus.Processing) {
      throw new ForbiddenError('PAYMENT_NOT_PROCESSING');
    }

    const valid = this.razorpayService.verifySignature(
      input.razorpayOrderId,
      input.razorpayPaymentId,
      input.razorpaySignature,
    );

    if (!valid) {
      await this.paymentRepo.update(payment.id, {
        status: PaymentStatus.Failed,
      });
      throw new ForbiddenError('INVALID_RAZORPAY_SIGNATURE');
    }

    return this.settleRazorpayRidePayment(
      payment,
      activeOrder,
      input.razorpayOrderId,
      input.razorpayPaymentId,
    );
  }

  async settleRazorpayRidePayment(
    payment: PaymentEntity,
    activeOrder: ActiveOrderRedisSnapshot,
    razorpayOrderId: string,
    razorpayPaymentId: string,
  ): Promise<TopUpWalletStatus> {
    const waitingChargeAmount = activeOrder.waitingChargeAmount ?? 0;

const rideBalance =
  activeOrder.costEstimateForRider +
  waitingChargeAmount -
  activeOrder.totalPaid;

const gatewayFeeAmount =
  (rideBalance * (activeOrder.paymentGatewayFeePercent ?? 0)) / 100;

const expectedAmount = rideBalance + gatewayFeeAmount + payment.tip;

this.logger.log(
  `[RAZORPAY-VERIFY] order=${activeOrder.id} ` +
    `paymentAmount=${payment.amount} ` +
    `costEstimateForRider=${activeOrder.costEstimateForRider} ` +
    `waitingChargeAmount=${waitingChargeAmount} ` +
    `totalPaid=${activeOrder.totalPaid} ` +
    `gatewayFeeAmount=${gatewayFeeAmount} ` +
    `tip=${payment.tip} ` +
    `expectedAmount=${expectedAmount}`,
);

if (Math.abs(payment.amount - expectedAmount) > 0.01) {
  await this.paymentRepo.update(payment.id, {
    status: PaymentStatus.Failed,
  });
  throw new ForbiddenError('PAYMENT_AMOUNT_MISMATCH');
}

    // Atomic claim: only the request that flips Processing -> Success may credit the driver.
    const claim = await this.paymentRepo.update(
      { id: payment.id, status: PaymentStatus.Processing },
      {
        status: PaymentStatus.Success,
        transactionNumber: razorpayPaymentId,
        externalReferenceNumber: razorpayOrderId,
      },
    );
    if (!claim.affected) {
      // Another request already processed this payment.
      return TopUpWalletStatus.OK;
    }

    await this.driverService.rechargeWallet({
      action: TransactionAction.Recharge,
      rechargeType: DriverRechargeTransactionType.OrderFee,
      amount: activeOrder.costEstimateForDriver,
      requestId: parseInt(activeOrder.id),
      status: TransactionStatus.Done,
      currency: activeOrder.currency,
      driverId: parseInt(activeOrder.driverId),
    });

    if (payment.tip > 0) {
      await this.driverService.rechargeWallet({
        action: TransactionAction.Recharge,
        rechargeType: DriverRechargeTransactionType.Gift,
        amount: payment.tip,
        requestId: parseInt(activeOrder.id),
        status: TransactionStatus.Done,
        currency: activeOrder.currency,
        driverId: parseInt(activeOrder.driverId),
      });
    }

    await this.finishOrderWithReview(activeOrder);

    return TopUpWalletStatus.OK;
  }

  async handleRazorpayWebhook(
    razorpayOrderId: string,
    razorpayPaymentId: string,
  ): Promise<void> {
    const payment = await this.paymentRepo.findOne({
      where: {
        userType: 'rider',
        transactionNumber: razorpayOrderId,
        status: PaymentStatus.Processing,
      },
    });
    if (!payment || !payment.orderNumber) {
      this.logger.log(`[RAZORPAY-WEBHOOK] ${razorpayOrderId} already handled or not a ride payment`);
      return;
    }
    const activeOrder = await this.activeOrderRedisService.getActiveOrder(
      payment.orderNumber,
    );
    if (activeOrder == null) {
      this.logger.warn(`[RAZORPAY-WEBHOOK] active order ${payment.orderNumber} not found`);
      return;
    }
    await this.settleRazorpayRidePayment(
      payment,
      activeOrder,
      razorpayOrderId,
      razorpayPaymentId,
    );
  }

  private async finishOrderWithReview(
    activeOrder: ActiveOrderRedisSnapshot,
  ): Promise<void> {
    const [driver, rider] = await Promise.all([
      this.driverRedisService.getOnlineDriverMetaData(activeOrder.driverId),
      this.riderRedisService.getOnlineRider(activeOrder.riderId),
    ]);
    await Promise.all([
      this.riderRedisService.createEphemeralMessage(activeOrder.riderId, {
  messageId: `rate-driver-${activeOrder.id}`,
  type: RiderEphemeralMessageType.RateDriver,
  orderId: parseInt(activeOrder.id),
  serviceImageUrl: activeOrder.serviceImageAddress,
  serviceName: activeOrder.serviceName,
  vehicleName: driver?.vehicleName ?? null,
  driverFullName: driver?.firstName ?? activeOrder.driverFirstName ?? null,
  driverProfileUrl:
    driver?.avatarImageAddress ?? activeOrder.driverAvatarUrl ?? null,
  createdAt: new Date(),
  expiresAt: new Date(Date.now() + 12 * 60 * 60 * 1000),
}),
      this.driverRedisService.createEphemeralMessage(activeOrder.driverId, {
  messageId: `rate-rider-${activeOrder.id}`,
  type: DriverEphemeralMessageType.RateRider,
  orderId: parseInt(activeOrder.id),
  serviceImageUrl: activeOrder.serviceImageAddress,
  serviceName: activeOrder.serviceName,
  riderFullName:
    rider?.firstName ?? activeOrder.riderFirstName ?? null,
  riderProfileUrl:
    rider?.profileImageUrl ?? activeOrder.riderAvatarUrl ?? null,
  amount: 0,
  createdAt: new Date(),
  expiresAt: new Date(Date.now() + 12 * 60 * 60 * 1000),
}),
    ]);
    const finalOrderTotal =
  activeOrder.costEstimateForRider +
  (activeOrder.waitingChargeAmount ?? 0);

await this.sharedOrderService.saveActiveOrderToDisk(
  {
    ...activeOrder,
    status: OrderStatus.Finished,
    totalPaid: finalOrderTotal,
  },
  { finishTimestamp: new Date() },
);
    await this.activeOrderRedisService.deleteOrder(activeOrder.id);
    // OrderCompleted removes the order from the rider's stream AND triggers getEphemeralMessages()
    this.pubsub.publish(
      'rider.order.updated',
      { riderId: parseInt(activeOrder.riderId) },
      {
        type: RiderOrderUpdateType.OrderCompleted,
        orderId: parseInt(activeOrder.id),
        riderId: parseInt(activeOrder.riderId),
        status: OrderStatus.Finished,
      },
    );
    this.pubsub.publish(
      'driver.event',
      { driverId: parseInt(activeOrder.driverId) },
      {
        type: DriverEventType.ActiveOrderCompleted,
        orderId: parseInt(activeOrder.id),
        driverId: parseInt(activeOrder.driverId),
      },
    );
  }

  async getRecentPlaces(riderId: number): Promise<PlaceDTO[]> {
    // Get recent orders destinations and dedup them
    const orders = await this.orderRepository.find({
      where: { riderId },
      order: { id: 'DESC' },
      take: 10,
    });
    const places = orders.map((o) => o.places());
    const flatPlaces = places.flat();
    const dedupedPlaces = flatPlaces.filter(
      (place, index, self) =>
        index === self.findIndex((p) => p.address === place.address) &&
        place.address,
    );
    return dedupedPlaces;
  }
}
