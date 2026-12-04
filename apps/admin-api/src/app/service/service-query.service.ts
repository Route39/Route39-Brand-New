import {
  DeepPartial,
  DeleteOneOptions,
  QueryService,
  UpdateOneOptions,
} from '@ptc-org/nestjs-query-core';
import { MediaEntity, ServiceCategoryEntity } from '@ridy/database';
import { unlink } from 'fs/promises';
import { basename, join } from 'path';
import { TypeOrmQueryService } from '@ptc-org/nestjs-query-typeorm';
import { Inject } from '@nestjs/common';
import { CONTEXT } from '@nestjs/graphql';
import { InjectRepository } from '@nestjs/typeorm';
import { OperatorPermission } from '@ridy/database';
import { ServiceEntity } from '@ridy/database';
import { Repository } from 'typeorm';
import type { UserContext } from '../auth/authenticated-admin';
import { OperatorService } from '../operator/operator.service';

import { ServiceDTO } from './dto/service.dto';

@QueryService(ServiceDTO)
export class ServiceQueryService extends TypeOrmQueryService<ServiceDTO> {
  constructor(
    @InjectRepository(ServiceEntity)
    serviceRepo: Repository<ServiceEntity>,
    private operatorService: OperatorService,
    @Inject(CONTEXT)
    private userContext: UserContext,
  ) {
    super(serviceRepo, { useSoftDelete: true });
  }

  override async updateOne(
    id: string | number,
    update: DeepPartial<ServiceDTO>,
    opts?: UpdateOneOptions<ServiceDTO>,
  ): Promise<ServiceDTO> {
    const before = await this.getById(id, { filter: opts?.filter });
    const oldMediaId = before.mediaId;
    const result = await super.updateOne(id, update, opts);

    // Image field not sent: leave the image as it is.
    if (update.mediaId === undefined) return result;

    const newMediaId = update.mediaId === null ? null : Number(update.mediaId);
    // Write the column directly so the eager-loaded old image can't override it.
    await this.repo.update(id, { mediaId: newMediaId } as any);

    if (oldMediaId && Number(oldMediaId) !== newMediaId) {
      await this.deleteUnusedMedia(Number(oldMediaId));
    }
    return this.getById(id);
  }

  private async deleteUnusedMedia(mediaId: number): Promise<void> {
    const manager = this.repo.manager;
    const usedByService = await manager.count(ServiceEntity, {
      where: { mediaId },
      withDeleted: true,
    });
    const usedByCategory = await manager.count(ServiceCategoryEntity, {
      where: { mediaId },
      withDeleted: true,
    });
    if (usedByService || usedByCategory) return;

    const media = await manager.findOne(MediaEntity, { where: { id: mediaId } });
    if (!media) return;
    await manager.delete(MediaEntity, mediaId);

    if ((process.env.STORAGE_DRIVER ?? 'local').toLowerCase() === 'local') {
      const file = join(
        process.env.LOCAL_ROOT ?? '',
        'uploads',
        basename(media.address),
      );
      // The file may already be missing; that's fine.
      await unlink(file).catch(() => undefined);
    }
  }

  override async deleteOne(
    id: string | number,
    opts?: DeleteOneOptions<ServiceDTO>,
  ): Promise<ServiceDTO> {
    await this.operatorService.hasPermission(
      this.userContext.req.user.id,
      OperatorPermission.Services_Edit,
    );
    return super.deleteOne(id, opts);
  }
}
