import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';

export enum ScheduledNotificationFrequency {
  Once = 'Once',
  Daily = 'Daily',
}

export enum ScheduledNotificationAudience {
  Riders = 'Riders',
  Drivers = 'Drivers',
  Both = 'Both',
}

@Entity('scheduled_notification')
export class ScheduledNotificationEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column()
  title!: string;

  @Column({ type: 'text' })
  body!: string;

  @Column('enum', {
    enum: ScheduledNotificationFrequency,
    default: ScheduledNotificationFrequency.Once,
  })
  frequency!: ScheduledNotificationFrequency;

  @Column('enum', {
    enum: ScheduledNotificationAudience,
    default: ScheduledNotificationAudience.Riders,
  })
  audience!: ScheduledNotificationAudience;

  /** HH:mm in India time */
  @Column({ type: 'varchar', length: 5 })
  sendTime!: string;

  /** YYYY-MM-DD, only used when frequency is Once */
  @Column({ type: 'varchar', length: 10, nullable: true })
  sendDate?: string | null;

  @Column({ default: true })
  enabled!: boolean;

  /** YYYY-MM-DD (India date) of the last send, prevents double sending */
  @Column({ type: 'varchar', length: 10, nullable: true })
  lastSentDate?: string | null;

  @CreateDateColumn()
  createdAt!: Date;
}