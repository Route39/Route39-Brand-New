import { Inject, Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';

import { DriverService } from '../driver/driver.service';
import { REDIS } from '@ridy/database';
import { RedisClientType } from 'redis';

@Injectable()
export class CronJobService {
  constructor(
    private driverService: DriverService,
    @Inject(REDIS) readonly redisService: RedisClientType,
  ) {}

  @Interval(60_000)
  async cronTask() {
    // Only one server runs this at a time (safe for multiple servers).
    const lockKey = 'lock:cron:expire-drivers';
    const lockValue = `${process.pid}:${Date.now()}`;
    const lockAcquired = await this.redisService.set(lockKey, lockValue, {
      NX: true,
      EX: 50,
    });
    if (!lockAcquired) return;
    try {
    const logger = new Logger(CronJobService.name);
    const ts = Date.now();
    // Driver Locations Expire Time If Not Updated, 10 Minutes By Default
    const tsDriverMaxTime = ts - 10 * 60_000;
    const expiredDrivers: number[] = (
      await this.redisService.zRangeByScore(
        'driver:lastSeen',
        0,
        tsDriverMaxTime,
      )
    ).map((str) => parseInt(str));
    Logger.debug(`Found ${expiredDrivers.length} expired drivers`);
    // Expiring drivers locations with outdated location
    if (
      expiredDrivers.length > 0 &&
      process.env.DRIVERS_ALWAYS_ON?.toLowerCase() != 'true'
    ) {
      logger.debug(
        `Expiring ${expiredDrivers.length} drivers with outdated locations`,
      );
      await this.driverService.expireDriverStatus(expiredDrivers);
    }
    } catch (error) {
      Logger.error('Driver expiry cron failed', error as any, CronJobService.name);
    } finally {
      if ((await this.redisService.get(lockKey)) === lockValue) {
        await this.redisService.del(lockKey);
      }
    }
  }
}
