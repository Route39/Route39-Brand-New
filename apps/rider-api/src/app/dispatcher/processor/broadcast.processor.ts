import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Queue, Job } from 'bullmq';
import { DispatchConfig } from '@ridy/database';
import { DispatchPubSubService } from '../pubsub/dispatch-pubsub.service';
import { DriverSelectionService } from '../driver-selection.service';
import { Logger } from '@nestjs/common';

@Processor('dispatch-broadcast')
export class BroadcastConsumer extends WorkerHost {
  constructor(
    private readonly pubsub: DispatchPubSubService,
    @InjectQueue('dispatch-broadcast')
    private readonly attemptQueue: Queue<BroadcastDispatchJobData>,
    private readonly driverSelectionService: DriverSelectionService,
  ) {
    super();
  }

  async process(job: Job<BroadcastDispatchJobData, any, string>) {
    const { orderId, config, wave, radiusStep = 0 } = job.data;

    Logger.debug(
      `Processing broadcast dispatch job for order ${orderId}, wave: ${wave}, radiusStep: ${radiusStep}`,
      'BroadcastConsumer',
    );

    const drivers = await this.driverSelectionService.getRankedDrivers({
      orderId,
      config,
      radiusStep,
    });

    Logger.debug(
      `Found ${drivers.length} drivers for order ${orderId}`,
      'BroadcastConsumer',
    );

    // Calculate the slice of drivers for this wave based on waveSize
    const waveSize = config.broadcastConfig?.waveSize ?? 1;
    const startIndex = (wave - 1) * waveSize;
    const endIndex = startIndex + waveSize;
    const driversForThisWave = drivers.slice(startIndex, endIndex);

    Logger.debug(
      `Wave ${wave}: Sending to ${driversForThisWave.length} drivers (indices ${startIndex}-${endIndex - 1})`,
      'BroadcastConsumer',
    );

    if (driversForThisWave.length === 0) {
      Logger.debug(
        `No drivers available for wave ${wave}, order ${orderId}`,
        'BroadcastConsumer',
      );
      if (
        config.radiusExpansion?.enabled &&
        radiusStep < (config.radiusExpansion.maxSteps ?? 0)
      ) {
        const nextStep = radiusStep + 1;
        const delayMs = (config.radiusExpansion.intervalSeconds ?? 10) * 1000;
        Logger.debug(
          `Scheduling radius expansion step ${nextStep} for order ${orderId} in ${delayMs}ms`,
          'BroadcastConsumer',
        );
        await this.attemptQueue.add(
          'dispatch',
          { orderId, config, wave, radiusStep: nextStep },
          {
            delay: delayMs,
            jobId: `dispatch:${orderId}:radius:${nextStep}`,
          },
        );
      }
      return;
    }

    await this.pubsub.broadcastOrder(
      orderId,
      driversForThisWave,
      config.requestTimeoutSeconds,
    );

    if (
      config.broadcastConfig?.waveIntervalSeconds &&
      wave < (config.broadcastConfig?.maxWaves || 1)
    ) {
      Logger.debug(
        `Scheduling wave ${wave + 1} for order ${orderId} with delay ${config.broadcastConfig!.waveIntervalSeconds * 1000}ms`,
        'BroadcastConsumer',
      );
      await this.attemptQueue.add(
        'dispatch',
        { orderId, config, wave: wave + 1, radiusStep },
        {
          delay: config.broadcastConfig!.waveIntervalSeconds * 1000,
          jobId: `dispatch:${orderId}:wave:${wave + 1}`,
        },
      );
    }
  }
}
export class BroadcastDispatchJobData {
  orderId!: number;
  config!: DispatchConfig;
  wave!: number;
  radiusStep?: number;
}
