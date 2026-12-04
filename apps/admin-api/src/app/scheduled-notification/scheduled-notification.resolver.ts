import { UseGuards } from '@nestjs/common';
import { Args, ID, Mutation, Query, Resolver } from '@nestjs/graphql';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import {
  SaveScheduledNotificationInput,
  ScheduledNotificationDTO,
} from './scheduled-notification.dto';
import { ScheduledNotificationService } from './scheduled-notification.service';

@Resolver()
@UseGuards(JwtAuthGuard)
export class ScheduledNotificationResolver {
  constructor(private readonly service: ScheduledNotificationService) {}

  @Query(() => [ScheduledNotificationDTO])
  scheduledNotifications() {
    return this.service.list();
  }

  @Query(() => ScheduledNotificationDTO, { nullable: true })
  scheduledNotification(@Args('id', { type: () => ID }) id: number) {
    return this.service.get(Number(id));
  }

  @Mutation(() => ScheduledNotificationDTO)
  saveScheduledNotification(@Args('input') input: SaveScheduledNotificationInput) {
    return this.service.save(input);
  }

  @Mutation(() => Boolean)
  deleteScheduledNotification(@Args('id', { type: () => ID }) id: number) {
    return this.service.remove(Number(id));
  }
}