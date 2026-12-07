import { Inject, UseGuards } from '@nestjs/common';
import {
  Args,
  CONTEXT,
  ID,
  Int,
  Mutation,
  Query,
  Resolver,
} from '@nestjs/graphql';
import { RideOfferRedisService, RideOfferDTO } from '@ridy/database';
import { DriverRedisService } from '@ridy/database';
import { UserContext } from '../auth/authenticated-user';
import { GqlAuthGuard } from '../auth/jwt-gql-auth.guard';
import { OrderService } from './order.service';
import { RiderReviewInput } from './dto/rider-review.input';
import { UpdateStatusDTO } from './dto/update-status.dto';
import { ActiveOrderDTO } from './dto/active-order.dto';
import { PastOrderDTO } from './dto/past-order.dto';
import { OrderCancelReasonDTO } from './dto/cancel-reason.dto';
import { PickupRouteDTO, PickupRouteInput } from './dto/pickup-route.dto';
import { ForbiddenError } from '@nestjs/apollo';

@Resolver()
@UseGuards(GqlAuthGuard)
export class OrderResolver {
  constructor(
    @Inject(CONTEXT) private context: UserContext,
    private orderService: OrderService,
    private driverRedisService: DriverRedisService,
    private orderRedisService: RideOfferRedisService,
  ) {}

  // @Query(() => String, {
  //   nullable: true,
  //   description: 'DEV ONLY - fetch pickup OTP for testing. Remove before production.',
  // })
  // async devGetPickupOtp(
  //   @Args('orderId', { type: () => ID }) orderId: string,
  // ): Promise<string | null> {
  //   return this.orderService.devGetPickupOtp(Number(orderId));
  // }

  @Query(() => PickupRouteDTO, {
    description: 'Real driving distance and time between two points',
  })
  async pickupRoute(
    @Args('input', { type: () => PickupRouteInput }) input: PickupRouteInput,
  ): Promise<PickupRouteDTO> {
    return this.orderService.getPickupRoute(input);
  }

  @Query(() => [ActiveOrderDTO])
  async activeOrders(): Promise<ActiveOrderDTO[]> {
    const orders = await this.orderService.getActiveOrders(
      this.context.req.user.id,
    );
    return orders;
  }

  @Query(() => [RideOfferDTO], {
    description: 'Get all ride offers for the driver',
  })
  async rideOffers(): Promise<RideOfferDTO[]> {
    const driverId = this.context.req.user.id;
    const driverMetadata =
      await this.driverRedisService.getOnlineDriverMetaData(
        driverId.toString(),
      );
    if (!driverMetadata?.rideOfferIds) {
      return [];
    }
    // Filter out empty/invalid offerId values to prevent "Order metadata not found" errors
    const validOfferIds = driverMetadata.rideOfferIds.filter(
      (offerId) => offerId && offerId.trim() !== '',
    );
    const rideOffers = await Promise.all(
      validOfferIds.map((offerId) =>
        this.orderRedisService.getRideOfferMetadataAsRideOffer(offerId),
      ),
    );
    return rideOffers;
  }

  @Mutation(() => ActiveOrderDTO)
  async acceptRideOffer(
    @Args('orderId', { type: () => ID }) orderId: number,
  ): Promise<ActiveOrderDTO> {
    const driverId = this.context.req.user.id;
    const order = await this.orderRedisService.getRideOfferMetadata(
      orderId.toString(),
    );
    if (!order) {
      throw new ForbiddenError(`ORDER_ALREADY_TAKEN`); // to avoid order enumeration
    }
    if (!order.offeredToDriverIds.includes(driverId.toString())) {
      throw new ForbiddenError(`ORDER_NOT_OFFERED_TO_DRIVER`);
    }
    return this.orderService.acceptRideOffer({ orderId, driverId });
  }

  @Mutation(() => Boolean)
  async rejectRideOffer(
    @Args('orderId', { type: () => ID }) orderId: number,
  ): Promise<boolean> {
    const driverId = this.context.req.user.id;
    return this.orderService.rejectRideOffer({ orderId, driverId });
  }

  @Mutation(() => Boolean)
  async initiateCall(
    @Args('orderId', { type: () => ID, nullable: false }) orderId: number,
  ): Promise<boolean> {
    return this.orderService.initiateCall({
      orderId: orderId,
      driverId: this.context.req.user.id,
    });
  }

  @Mutation(() => Boolean)
  async submitReview(
    @Args('input', { type: () => RiderReviewInput }) input: RiderReviewInput,
  ): Promise<boolean> {
    await this.orderService.submitReview({
      ...input,
      driverId: this.context.req.user.id,
    });
    return true;
  }

  @Mutation(() => UpdateStatusDTO)
  async arrivedToPickup(
    @Args('orderId', { type: () => ID }) orderId: number,
  ): Promise<UpdateStatusDTO> {
    const result = await this.orderService.arrivedToPickup({
      orderId,
      driverId: this.context.req.user.id,
    });
    return result;
  }

  @Mutation(() => UpdateStatusDTO)
  async arrivedToDestination(
    @Args('orderId', { type: () => ID }) orderId: number,
  ): Promise<UpdateStatusDTO> {
    const result = await this.orderService.arrivedToDestination({
      orderId,
      driverId: this.context.req.user.id,
    });
    return result;
  }

  @Mutation(() => UpdateStatusDTO)
  async initiateRide(
    @Args('orderId', { type: () => ID }) orderId: number,
  ): Promise<UpdateStatusDTO> {
    const result = await this.orderService.initiateRide({
      orderId,
      driverId: this.context.req.user.id,
    });
    return result;
  }

  @Mutation(() => UpdateStatusDTO)
  async verifyPickupOtp(
    @Args('orderId', { type: () => ID }) orderId: number,
    @Args('otp', { type: () => String }) otp: string,
    @Args('waitSeconds', { type: () => Int, nullable: true })
    waitSeconds: number | null,
  ): Promise<UpdateStatusDTO> {
    const result = await this.orderService.verifyPickupOtp({
      orderId,
      driverId: this.context.req.user.id,
      otp,
      waitSeconds: waitSeconds ?? undefined,
    });
    return result;
  }

  @Mutation(() => UpdateStatusDTO)
  async cancelRide(
    @Args('orderId', { type: () => ID }) orderId: number,
    @Args('reasonId', { type: () => ID }) reasonId: number,
    @Args('reasonNote', { type: () => String, nullable: true })
    reasonNote: string | null,
  ): Promise<UpdateStatusDTO> {
    const result = await this.orderService.cancelRide({
      orderId,
      driverId: this.context.req.user.id,
      reasonId,
      reasonNote,
    });
    return result;
  }

  @Query(() => [PastOrderDTO])
  async pastOrders(
    @Args('page', { type: () => Int, nullable: true }) page?: number,
    @Args('limit', { type: () => Int, nullable: true }) limit?: number,
  ): Promise<PastOrderDTO[]> {
    const orders = await this.orderService.getPastOrders(
      this.context.req.user.id,
      page,
      limit,
    );
    return orders;
  }

  @Query(() => [OrderCancelReasonDTO])
  async cancelReasons(): Promise<OrderCancelReasonDTO[]> {
    return this.orderService.getCancelReasons();
  }

  @Mutation(() => UpdateStatusDTO)
  async riderPaidInCash(
    @Args('orderId', { type: () => ID }) orderId: number,
  ): Promise<UpdateStatusDTO> {
    const driverId = this.context.req.user.id;
    return this.orderService.riderPaidInCash({ orderId, driverId });
  }

  @Mutation(() => UpdateStatusDTO)
  async submitOrderFee(
    @Args('orderId', { type: () => ID }) orderId: number,
    @Args('fee', { type: () => Number }) fee: number,
  ): Promise<UpdateStatusDTO> {
    const driverId = this.context.req.user.id;
    return this.orderService.submitOrderFee({ orderId, driverId, fee });
  }
}
