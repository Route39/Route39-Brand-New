import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { CouponEntity } from '../entities/coupon.entity';
import { TaxiOrderEntity } from '../entities/taxi/taxi-order.entity';
import { ForbiddenError } from '@nestjs/apollo';
import { LessThanOrEqual, MoreThanOrEqual, Repository } from 'typeorm';
import { CampaignCodeEntity, CampaignEntity } from '../entities';
import { OrderStatus } from '../entities/enums/order-status.enum';

@Injectable()
export class CommonCouponService {
  constructor(
    @InjectRepository(CouponEntity)
    private couponRepo: Repository<CouponEntity>,
    @InjectRepository(CampaignCodeEntity)
    private campaignCodeRepo: Repository<CampaignCodeEntity>,
    @InjectRepository(TaxiOrderEntity)
    private requestRepo: Repository<TaxiOrderEntity>,
  ) {}

  applyCouponOnPrice(coupon: CouponEntity | undefined, price: number): number {
    if (coupon == null) return price;
    price *= (100.0 - coupon.discountPercent) / 100.0;
    price -= coupon.discountFlat;
    return Math.max(0, price);
  }

  /**
   * Coupon discount is calculated on the rider's TOTAL (base fare + GST +
   * platform fee) and capped at that total. It is still taken off the
   * base-fare component, so every "costAfterCoupon + fees" total keeps
   * working: total after coupon = base + fees - discount (never below 0).
   */
  applyCouponOnTotal(
    coupon: CouponEntity | undefined,
    baseCost: number,
    feesAmount: number,
  ): number {
    if (coupon == null) return baseCost;
    const total = baseCost + feesAmount;
    const discount = Math.min(
      total,
      (total * coupon.discountPercent) / 100.0 + coupon.discountFlat,
    );
    return baseCost - Math.max(0, discount);
  }

  /**
   * A coupon applies only when the ride amount (base fare + GST + platform fee)
   * is MORE than the discount it would give.
   */
  isCouponApplicable(coupon: CouponEntity, rideAmount: number): boolean {
    const discount =
      (rideAmount * (coupon.discountPercent ?? 0)) / 100 +
      (coupon.discountFlat ?? 0);
    return rideAmount > discount;
  }

  /** Ride amount above which the coupon applies (shown in the error message). */
  couponMinimumRideAmount(coupon: CouponEntity): number {
    const percent = coupon.discountPercent ?? 0;
    if (percent >= 100) return 0;
    const min = (coupon.discountFlat ?? 0) / (1 - percent / 100);
    return Math.round(min * 100) / 100;
  }

  async getCouponInfo(input: {
    code: string;
    riderId?: number;
  }): Promise<CouponEntity | undefined> {
    const coupon = await this.couponRepo.findOneBy({ code: input.code });
    if (coupon != null) {
      if (coupon.expireAt == null || coupon.expireAt < new Date()) {
        throw new ForbiddenError('Coupon expired');
      }
      if (input.riderId != null) {
        const requestsWithCoupon = await this.requestRepo.count({
          where: { riderId: input.riderId, couponId: coupon.id },
        });
        if (requestsWithCoupon >= coupon.manyTimesUserCanUse) {
          throw new ForbiddenError('Coupon already used.');
        }
      }
      if (!coupon.isEnabled) {
        throw new ForbiddenError('Coupon is disabled.');
      }
      const timesCouponUsed = await this.requestRepo.count({
        where: { couponId: coupon.id },
      });
      if (timesCouponUsed >= coupon.manyUsersCanUse) {
        throw new ForbiddenError('Coupon usage limit exceeded.');
      }
      return coupon;
    }
    let newCampaign = await this.getNewCampaign(input.code);
    if (newCampaign) {
      return {
        ...newCampaign,
        code: input.code,
        title: newCampaign.name,
        creditGift: 0,
        riders: [],
        orders: [],
      };
    }
    return undefined;
  }

  async checkCoupon(
    code: string,
    riderId?: number,
  ): Promise<CouponEntity | undefined> {
    const coupon = await this.couponRepo.findOneBy({ code });
    if (coupon == null) {
      return undefined;
    }
    if (coupon.expireAt == null || coupon.expireAt < new Date()) {
      throw new ForbiddenError('Coupon expired');
    }
    if (coupon.startAt != null && coupon.startAt > new Date()) {
      throw new ForbiddenError('Coupon is not active yet.');
    }
    if (riderId != null) {
      const requestsWithCoupon = await this.requestRepo.count({
        where: { riderId, couponId: coupon.id },
      });
      if (requestsWithCoupon >= coupon.manyTimesUserCanUse) {
        throw new ForbiddenError('Coupon already used.');
      }
      if (coupon.isFirstTravelOnly) {
        const completedRidesCount = await this.requestRepo.count({
          where: { riderId, status: OrderStatus.Finished },
        });
        if (completedRidesCount > 0) {
          throw new ForbiddenError('Coupon only valid for first ride.');
        }
      }
    }
    if (!coupon.isEnabled) {
      throw new ForbiddenError('Coupon is disabled.');
    }
    const timesCouponUsed = await this.requestRepo.count({
      where: { couponId: coupon.id },
    });
    if (timesCouponUsed >= coupon.manyUsersCanUse) {
      throw new ForbiddenError('Coupon usage limit exceeded.');
    }
    return coupon;
  }

  /**
   * True when this rider still has at least one usable coupon: enabled, inside
   * its start/expiry window, under its overall limit, not used up by this
   * rider, and (for first-ride-only coupons) the rider has no finished ride.
   * The rider app uses this to decide whether to show the coupon field.
   */
  async hasAvailableCoupon(riderId: number): Promise<boolean> {
    return (await this.getAvailableCoupons(riderId)).length > 0;
  }

  /**
   * True when a coupon's name marks it as the "first ride" offer:
   * "first ride", "first-ride", "FIRST RIDE", "FirstRide"... (case-insensitive).
   */
  static isFirstRideName(title?: string | null): boolean {
    return /^first[\s_-]*ride$/i.test((title ?? '').trim());
  }

  /** All coupons this rider can use right now (same rules as above). */
  async getAvailableCoupons(riderId: number): Promise<CouponEntity[]> {
    const now = new Date();
    const available: CouponEntity[] = [];
    const coupons = await this.couponRepo.find({
      where: {
        isEnabled: true,
        startAt: LessThanOrEqual(now),
        expireAt: MoreThanOrEqual(now),
      },
    });
    let finishedRides: number | undefined;
    for (const coupon of coupons) {
      const usedByRider = await this.requestRepo.count({
        where: { riderId, couponId: coupon.id },
      });
      if (usedByRider >= coupon.manyTimesUserCanUse) continue;

      const usedByAll = await this.requestRepo.count({
        where: { couponId: coupon.id },
      });
      if (usedByAll >= coupon.manyUsersCanUse) continue;

      if (coupon.isFirstTravelOnly) {
        if (finishedRides === undefined) {
          finishedRides = await this.requestRepo.count({
            where: { riderId, status: OrderStatus.Finished },
          });
        }
        if (finishedRides > 0) continue;
      }
      available.push(coupon);
    }
    return available;
  }

  /** The currently active "first ride" coupon (found by its name), newest first. */
  async getFirstRideCoupon(): Promise<CouponEntity | undefined> {
    const now = new Date();
    const coupons = await this.couponRepo.find({
      where: {
        isEnabled: true,
        startAt: LessThanOrEqual(now),
        expireAt: MoreThanOrEqual(now),
      },
      order: { id: 'DESC' },
    });
    return coupons.find((c) => CommonCouponService.isFirstRideName(c.title));
  }

  async getNewCampaign(code: string): Promise<CampaignEntity | undefined> {
    const campaignCode = await this.campaignCodeRepo.findOne({
      where: {
        code: code,
      },
      relations: {
        campaign: true,
      },
    });
    return campaignCode?.campaign;
  }

  async applyCoupon(
    code: string,
    orderId: number,
    riderId: number,
  ): Promise<TaxiOrderEntity> {
    Logger.log(
      `Applying coupon ${code} for order ${orderId}, rider ${riderId}`,
    );

    const coupon = await this.checkCoupon(code, riderId);
    if (coupon != null) {
      let request = await this.requestRepo.findOneOrFail({
        where: { id: orderId },
        relations: { service: true },
      });
      const rideAmount =
        request.costBest +
        request.waitMinutes * request.service.perMinuteWait +
        (request.gstAmount ?? 0) +
        (request.platformFeeAmount ?? 0);
      if (!this.isCouponApplicable(coupon, rideAmount)) {
        Logger.warn(
          `Coupon ${code} not applied to order ${orderId}: ride amount ${rideAmount} is not above the coupon discount`,
        );
        return request;
      }
      const finalCost = this.applyCouponOnTotal(
        coupon,
        request.costBest + request.waitMinutes * request.service.perMinuteWait,
        (request.gstAmount ?? 0) + (request.platformFeeAmount ?? 0),
      );
      await this.requestRepo.update(request.id, {
        couponId: coupon?.id,
        costAfterCoupon: finalCost,
      });
      Logger.log(
        `Coupon ${code} applied successfully, final cost: ${finalCost}`,
      );

      request = await this.requestRepo.findOneOrFail({
        where: { id: orderId, riderId: riderId },
        relations: { service: true },
      });
      return request;
    }

    const newCampaign = await this.getNewCampaign(code);
    if (newCampaign) {
      Logger.log(`Campaign ${newCampaign.name} found for code ${code}`);

      let request = await this.requestRepo.findOneOrFail({
        where: { id: orderId, riderId: riderId },
        relations: { service: true },
      });
      const finalCost = this.applyCouponOnPrice(
        {
          ...newCampaign,
          code: code,
          title: newCampaign.name,
          creditGift: 0,
          riders: [],
          orders: [],
        },
        request.costBest + request.waitMinutes * request.service.perMinuteWait,
      );
      await this.requestRepo.update(request.id, {
        campaignCodeId: newCampaign?.id,
        costAfterCoupon: finalCost,
      });
      Logger.log(`Campaign applied successfully, final cost: ${finalCost}`);

      request = await this.requestRepo.findOneOrFail({
        where: { id: orderId, riderId: riderId },
        relations: { service: true },
      });
      this.campaignCodeRepo.update(newCampaign!.id, {
        usedAt: new Date(),
        customerId: riderId,
      });
      return request;
    }

    Logger.warn(`No valid coupon or campaign found for code ${code}`);
    return this.requestRepo.findOneOrFail({
      where: { id: orderId, riderId: riderId },
    });
  }
}
