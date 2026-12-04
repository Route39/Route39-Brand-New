import { MigrationInterface, QueryRunner, TableColumn } from 'typeorm';

export class ServiceNotificationRadius1789800000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    if (await queryRunner.hasColumn('service', 'notificationRadius')) return;
    await queryRunner.addColumn(
      'service',
      new TableColumn({ name: 'notificationRadius', type: 'int', isNullable: true }),
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.dropColumn('service', 'notificationRadius');
  }
}