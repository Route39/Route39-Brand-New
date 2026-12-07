import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import * as express from 'express';

import { DriverAPIModule } from './app/driver-api.module';
import { initializeApp } from 'firebase-admin/app';
import { credential } from 'firebase-admin';
import { applyHttpHardening, loadSecrets } from '@ridy/database';

import './instrument';
import { getConfig } from 'license-verify';

async function bootstrap() {
  await loadSecrets();
  const app = await NestFactory.create(DriverAPIModule.register());

  // Increase body size limit to 20MB
  app.use(express.json({ limit: '20mb' }));
  app.use(express.urlencoded({ limit: '20mb', extended: true }));

  const port = parseInt(process.env.DRIVER_API_PORT || '3000', 10);
  app.enableShutdownHooks();
  applyHttpHardening(app, 'Driver API');
  const config = await getConfig(process.env.NODE_ENV ?? 'production').catch((e: any) => { Logger.warn('License server unreachable, using local Firebase key: ' + e?.message, 'Bootstrap'); return { firebaseProjectPrivateKey: 'firebase-adminsdk.json' } as any; });
  if (config != null && config.firebaseProjectPrivateKey != null) {
    initializeApp({
      credential: credential.cert(
        `${process.cwd()}/config/${config.firebaseProjectPrivateKey}`,
      ),
    });
  }
  await app.listen(port, () => {
    Logger.log('Listening at http://localhost:' + port, 'Driver API');
  });
}

bootstrap();
