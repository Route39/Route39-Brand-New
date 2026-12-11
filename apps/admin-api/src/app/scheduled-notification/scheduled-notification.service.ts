import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { existsSync } from 'fs';
import { Cron } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { credential, messaging } from 'firebase-admin';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getConfig } from 'license-verify';
import {
  CustomerEntity,
  DriverEntity,
  ScheduledNotificationAudience,
  ScheduledNotificationEntity,
  ScheduledNotificationFrequency,
} from '@ridy/database';
import { IsNull, MoreThan, Not, Repository } from 'typeorm';
import { SaveScheduledNotificationInput } from './scheduled-notification.dto';

const TZ = 'Asia/Kolkata';
const GRACE_MINUTES = 30;

function nowInIndia(): { date: string; minutes: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(new Date());
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '00';
  return {
    date: `${get('year')}-${get('month')}-${get('day')}`,
    minutes: (Number(get('hour')) % 24) * 60 + Number(get('minute')),
  };
}

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

@Injectable()
export class ScheduledNotificationService {
  private readonly logger = new Logger(ScheduledNotificationService.name);

  constructor(
    @InjectRepository(ScheduledNotificationEntity)
    private readonly repo: Repository<ScheduledNotificationEntity>,
    @InjectRepository(CustomerEntity)
    private readonly customerRepo: Repository<CustomerEntity>,
    @InjectRepository(DriverEntity)
    private readonly driverRepo: Repository<DriverEntity>,
  ) {}

  list() {
    return this.repo.find({ order: { id: 'DESC' } });
  }

  get(id: number) {
    return this.repo.findOne({ where: { id } });
  }

  async save(input: SaveScheduledNotificationInput) {
    if (!input.title?.trim()) throw new BadRequestException('Title is required');
    if (!input.body?.trim()) throw new BadRequestException('Notification text is required');
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(input.sendTime ?? '')) {
      throw new BadRequestException('Time must be in HH:mm format');
    }
    const isOnce = input.frequency === ScheduledNotificationFrequency.Once;
    if (isOnce && !/^\d{4}-\d{2}-\d{2}$/.test(input.sendDate ?? '')) {
      throw new BadRequestException('Date is required for a one-time notification');
    }
    const values = {
      title: input.title.trim(),
      body: input.body.trim(),
      frequency: input.frequency,
      audience: input.audience,
      sendTime: input.sendTime,
      sendDate: isOnce ? input.sendDate! : null,
      enabled: input.enabled,
    };

    if (input.id) {
      const existing = await this.repo.findOneByOrFail({ id: Number(input.id) });
      const scheduleChanged =
        existing.sendTime !== values.sendTime ||
        existing.frequency !== values.frequency ||
        (existing.sendDate ?? null) !== values.sendDate;
      Object.assign(existing, values);
      if (scheduleChanged) existing.lastSentDate = null;
      return this.repo.save(existing);
    }
    return this.repo.save(this.repo.create(values));
  }

  async remove(id: number) {
    await this.repo.delete(id);
    return true;
  }

  /** Runs every minute (India time) and sends anything that is due. */
  @Cron('0 * * * * *', { timeZone: TZ })
  async sendDueNotifications() {
    const { date, minutes } = nowInIndia();
    const candidates = await this.repo.find({ where: { enabled: true } });

    for (const n of candidates) {
      if (n.lastSentDate === date) continue;
      if (n.frequency === ScheduledNotificationFrequency.Once && n.sendDate !== date) continue;
      const late = minutes - toMinutes(n.sendTime);
      if (late < 0 || late > GRACE_MINUTES) continue;

      // Claim it first so two servers (or two minutes) can never send it twice.
      const claim = await this.repo
        .createQueryBuilder()
        .update(ScheduledNotificationEntity)
        .set({ lastSentDate: date })
        .where('id = :id', { id: n.id })
        .andWhere('(lastSentDate IS NULL OR lastSentDate <> :date)', { date })
        .execute();
      if (!claim.affected) continue;

      const progress = { sent: 0 };

      try {
        await this.send(n, progress);
      } catch (error) {
        this.logger.error(`Scheduled notification ${n.id} failed, will retry`, error as any);
        // Retry only if nothing was sent, so users never get duplicates
        if (progress.sent === 0) {
          await this.repo.update(n.id, { lastSentDate: n.lastSentDate ?? null });
        }
      }
    }
  }

  private async ensureFirebase(): Promise<void> {
    if (getApps().length > 0) return;
    const config = await getConfig(process.env.NODE_ENV ?? 'production').catch(
      () => null,
    );
    const fileName = config?.firebaseProjectPrivateKey || 'firebase-adminsdk.json';
    const filePath = `${process.cwd()}/config/${fileName}`;
    if (!existsSync(filePath)) {
      throw new Error(`Firebase key file not found at ${filePath}`);
    }
    initializeApp({ credential: credential.cert(filePath) });
  }

  private async send(
    n: ScheduledNotificationEntity,
    progress: { sent: number } = { sent: 0 },
  ) {
    await this.ensureFirebase();
        const tokens = new Set<string>(); // de-duplication only
    let success = 0;
    let failure = 0;
    let total = 0;
    let batch: string[] = [];
    const flush = async () => {
      if (batch.length === 0) return;
      const result = await messaging().sendEachForMulticast({
        tokens: batch,
        notification: { title: n.title, body: n.body },
        data: { type: 'engagement' },
        android: { notification: { channelId: 'engagement', icon: 'notification_icon' } },
      });
      success += result.successCount;
      failure += result.failureCount;
      total += batch.length;
      progress.sent += batch.length;
      batch = [];
    };
    const addToken = async (t?: string | null) => {
      if (!t || tokens.has(t)) return;
      tokens.add(t);
      batch.push(t);
      if (batch.length === 500) await flush();
    };
    const PAGE = 1000;
    try {

    if (
      n.audience === ScheduledNotificationAudience.Riders ||
      n.audience === ScheduledNotificationAudience.Both
    ) {
      let lastId = 0;
      for (;;) {
        const page = await this.customerRepo.find({
          where: { notificationPlayerId: Not(IsNull()), id: MoreThan(lastId) },
          select: ['id', 'notificationPlayerId'],
          order: { id: 'ASC' },
          take: PAGE,
        });
        if (page.length === 0) break;
        for (const r of page) await addToken(r.notificationPlayerId);
        lastId = page[page.length - 1].id;
      }
    }
    if (
      n.audience === ScheduledNotificationAudience.Drivers ||
      n.audience === ScheduledNotificationAudience.Both
    ) {
      let lastId = 0;
      for (;;) {
        const page = await this.driverRepo.find({
          where: { notificationPlayerId: Not(IsNull()), id: MoreThan(lastId) },
          select: ['id', 'notificationPlayerId'],
          order: { id: 'ASC' },
          take: PAGE,
        });
        if (page.length === 0) break;
        for (const d of page) await addToken(d.notificationPlayerId);
        lastId = page[page.length - 1].id;
      }
    }
    await flush();
    } catch (error) {
      // Some devices already got it: don't let the retry send it to them again.
      if (total > 0) {
        this.logger.error(
          `Scheduled notification ${n.id} stopped after ${total} devices; not retrying to avoid duplicates`,
          error as any,
        );
        return;
      }
      throw error; // nothing was sent yet, so the normal retry is safe
    }
    this.logger.log(
      `Scheduled notification ${n.id} sent to ${total} devices (${success} ok, ${failure} failed)`,
    );
  }
}