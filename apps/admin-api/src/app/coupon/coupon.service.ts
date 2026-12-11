import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { CampaignCodeEntity, CouponEntity } from '@ridy/database';
import { CampaignEntity } from '@ridy/database';
import { Repository } from 'typeorm';
import { CreateCampaignInput } from './dto/create-campaign.input';
import { join } from 'path';
import { randomBytes } from 'crypto';
import { writeFile } from 'fs/promises';
import { json2csv } from 'json-2-csv';

@Injectable()
export class CouponService implements OnModuleInit {
  constructor(
    @InjectRepository(CouponEntity)
    private couponRepository: Repository<CouponEntity>,
    @InjectRepository(CampaignEntity)
    private campaignRepository: Repository<CampaignEntity>,
    @InjectRepository(CampaignCodeEntity)
    private campaignCodeRepository: Repository<CampaignCodeEntity>,
  ) {}

  // Route39: make sure the default FIRSTRIDE coupon exists (created once, disabled).
  async onModuleInit(): Promise<void> {
    try {
      const exists = await this.couponRepository.findOneBy({ code: 'FIRSTRIDE' });
      if (exists) return;
      await this.couponRepository.insert({
        code: 'FIRSTRIDE',
        title: 'FIRSTRIDE',
        description: 'Route39 coupon',
        manyUsersCanUse: 1000000000,
        manyTimesUserCanUse: 1,
        minimumCost: 0,
        maximumCost: 0,
        startAt: new Date('2000-01-01T00:00:00.000Z'),
        expireAt: new Date('2099-12-31T23:59:59.000Z'),
        discountPercent: 0,
        discountFlat: 100,
        creditGift: 0,
        isEnabled: false,
        isFirstTravelOnly: false,
      });
      Logger.log('Default FIRSTRIDE coupon created', 'CouponService');
    } catch (err) {
      Logger.warn(`FIRSTRIDE seed skipped: ${(err as Error).message}`, 'CouponService');
    }
  }

  async createCampaign(input: CreateCampaignInput): Promise<CampaignEntity> {
    const campaign = this.campaignRepository.create();
    campaign.name = input.name;
    campaign.description = input.description;
    campaign.manyUsersCanUse = input.manyUsersCanUse;
    campaign.manyTimesUserCanUse = input.manyTimesUserCanUse;
    campaign.minimumCost = input.minimumCost;
    campaign.maximumCost = input.maximumCost;
    campaign.startAt = input.startAt;
    campaign.expireAt = input.expireAt;
    campaign.discountPercent = input.discountPercent;
    campaign.discountFlat = input.discountFlat;
    campaign.isFirstTravelOnly = input.isFirstTravelOnly;
    campaign.isEnabled = true;
    await this.campaignRepository.save(campaign);
    const codes = Array.from({ length: input.codesCount }).map(() => ({
      code: randomBytes(6).toString('hex'),
      campaignId: campaign.id,
    }));
    await this.campaignCodeRepository.save(codes, { chunk: 500 });
    return campaign;
  }

  async exportCampaignCodes(input: {
    batchId: number;
    operatorId: number;
  }): Promise<{ url: string }> {
    const { batchId } = input;
    const result = await this.campaignCodeRepository.find({
      where: {
        campaignId: batchId,
        customerId: null,
      },
      select: {
        code: true,
      },
    });
    const str = await json2csv(result);
    const fileName = `${new Date().getTime().toString()}.csv`;
    await writeFile(
      join(process.cwd(), 'uploads', `${new Date().getTime().toString()}.csv`),
      str,
    );
    return {
      url: `uploads/${fileName}`,
    };
  }
}
