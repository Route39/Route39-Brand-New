import { Field, ObjectType } from '@nestjs/graphql';

@ObjectType('PlaceSuggestion')
export class PlaceSuggestionDTO {
  @Field(() => String)
  placeId!: string;
  @Field(() => String)
  title!: string;
  @Field(() => String)
  address!: string;
}
