import { Field, ID, InputType, ObjectType, registerEnumType } from '@nestjs/graphql';
import {
  ScheduledNotificationAudience,
  ScheduledNotificationFrequency,
} from '@ridy/database';

registerEnumType(ScheduledNotificationFrequency, { name: 'ScheduledNotificationFrequency' });
registerEnumType(ScheduledNotificationAudience, { name: 'ScheduledNotificationAudience' });

@ObjectType('ScheduledNotification')
export class ScheduledNotificationDTO {
  @Field(() => ID)
  id!: number;
  @Field(() => String)
  title!: string;
  @Field(() => String)
  body!: string;
  @Field(() => ScheduledNotificationFrequency)
  frequency!: ScheduledNotificationFrequency;
  @Field(() => ScheduledNotificationAudience)
  audience!: ScheduledNotificationAudience;
  @Field(() => String)
  sendTime!: string;
  @Field(() => String, { nullable: true })
  sendDate?: string | null;
  @Field(() => Boolean)
  enabled!: boolean;
  @Field(() => String, { nullable: true })
  lastSentDate?: string | null;
}

@InputType()
export class SaveScheduledNotificationInput {
  @Field(() => ID, { nullable: true })
  id?: number;
  @Field(() => String)
  title!: string;
  @Field(() => String)
  body!: string;
  @Field(() => ScheduledNotificationFrequency)
  frequency!: ScheduledNotificationFrequency;
  @Field(() => ScheduledNotificationAudience)
  audience!: ScheduledNotificationAudience;
  @Field(() => String)
  sendTime!: string;
  @Field(() => String, { nullable: true })
  sendDate?: string | null;
  @Field(() => Boolean)
  enabled!: boolean;
}