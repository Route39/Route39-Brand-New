import { Field, Float, ID, ObjectType } from '@nestjs/graphql';

@ObjectType('AvailableCoupon')
export class AvailableCouponDTO {
  @Field(() => ID)
  id!: number;

  @Field(() => String)
  title!: string;

  @Field(() => String)
  code!: string;

  @Field(() => Float)
  discountFlat!: number;

  @Field(() => Float)
  discountPercent!: number;

  @Field(() => Boolean)
  isFirstRide!: boolean;

  @Field(() => String, { nullable: true })
  expireAt?: string;
}