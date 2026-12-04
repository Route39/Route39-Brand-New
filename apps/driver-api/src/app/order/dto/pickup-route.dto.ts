import { Field, Float, InputType, ObjectType } from '@nestjs/graphql';

@InputType()
export class PickupRouteInput {
  @Field(() => Float)
  fromLat!: number;

  @Field(() => Float)
  fromLng!: number;

  @Field(() => Float)
  toLat!: number;

  @Field(() => Float)
  toLng!: number;
}

@ObjectType()
export class PickupRouteDTO {
  @Field(() => Float, { description: 'Driving distance in metres' })
  distance!: number;

  @Field(() => Float, { description: 'Driving time in seconds' })
  duration!: number;
}