import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CustomerEntity, DriverEntity, ScheduledNotificationEntity } from '@ridy/database';
import { ScheduledNotificationResolver } from './scheduled-notification.resolver';
import { ScheduledNotificationService } from './scheduled-notification.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([ScheduledNotificationEntity, CustomerEntity, DriverEntity]),
  ],
  providers: [ScheduledNotificationService, ScheduledNotificationResolver],
})
export class ScheduledNotificationModule {}