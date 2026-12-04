import { MigrationInterface, QueryRunner, TableColumn } from 'typeorm';

export class BookedForSomeone1789900000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.addColumns('request', [
      new TableColumn({
        name: 'passengerName',
        type: 'varchar',
        length: '100',
        isNullable: true,
      }),
      new TableColumn({
        name: 'passengerMobileNumber',
        type: 'varchar',
        length: '20',
        isNullable: true,
      }),
      new TableColumn({
        name: 'sendOtpToPassenger',
        type: 'boolean',
        isNullable: false,
        default: false,
      }),
    ]);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.dropColumn('request', 'sendOtpToPassenger');
    await queryRunner.dropColumn('request', 'passengerMobileNumber');
    await queryRunner.dropColumn('request', 'passengerName');
  }
}