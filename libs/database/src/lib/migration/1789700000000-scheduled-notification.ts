import { MigrationInterface, QueryRunner, Table } from 'typeorm';

export class ScheduledNotification1789700000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    if (await queryRunner.hasTable('scheduled_notification')) return;
    await queryRunner.createTable(
      new Table({
        name: 'scheduled_notification',
        columns: [
          { name: 'id', type: 'int', isPrimary: true, isGenerated: true, generationStrategy: 'increment' },
          { name: 'title', type: 'varchar', length: '255' },
          { name: 'body', type: 'text' },
          { name: 'frequency', type: 'enum', enum: ['Once', 'Daily'], default: "'Once'" },
          { name: 'audience', type: 'enum', enum: ['Riders', 'Drivers', 'Both'], default: "'Riders'" },
          { name: 'sendTime', type: 'varchar', length: '5' },
          { name: 'sendDate', type: 'varchar', length: '10', isNullable: true },
          { name: 'enabled', type: 'boolean', default: true },
          { name: 'lastSentDate', type: 'varchar', length: '10', isNullable: true },
          { name: 'createdAt', type: 'datetime', precision: 6, default: 'CURRENT_TIMESTAMP(6)' },
        ],
      }),
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.dropTable('scheduled_notification', true);
  }
}