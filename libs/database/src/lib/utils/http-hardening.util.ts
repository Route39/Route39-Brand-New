import { Logger } from '@nestjs/common';

export interface HardeningApp {
  enableCors: (options?: Record<string, unknown>) => void;
  use: (middleware: (req: any, res: any, next: () => void) => void) => void;
  getHttpAdapter?: () => { getInstance?: () => { disable?: (key: string) => void } };
}

/**
 * Applies shared HTTP security headers, configurable CORS, per-IP rate
 * limiting, and unhandledRejection logging across Route39 API services.
 */
export function applyHttpHardening(app: HardeningApp, serviceName: string): void {
  if (process.listenerCount('unhandledRejection') === 0) {
    process.on('unhandledRejection', (reason) => {
      Logger.error(
        'Unhandled promise rejection (process kept alive)',
        reason as any,
        serviceName,
      );
    });
  }

  app.getHttpAdapter?.()?.getInstance?.()?.disable?.('x-powered-by');

  const isProd =
    process.env.NODE_ENV === 'prod' || process.env.NODE_ENV === 'production';

  const windowMs = Math.max(
    1000,
    parseInt(process.env.RATE_LIMIT_WINDOW_MS || '60000', 10) || 60000,
  );
  const maxRequests = Math.max(
    10,
    parseInt(process.env.RATE_LIMIT_MAX || '600', 10) || 600,
  );
  const maxBuckets = 50000;
  const buckets = new Map<string, { count: number; resetAt: number }>();

  const pruneTimer = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of buckets) {
      if (entry.resetAt <= now) {
        buckets.delete(key);
      }
    }
  }, windowMs);
  pruneTimer.unref?.();

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (isProd) {
      res.setHeader(
        'Strict-Transport-Security',
        'max-age=31536000; includeSubDomains',
      );
    }

    if (req.method === 'OPTIONS') {
      next();
      return;
    }

    const cfIp = req.headers?.['cf-connecting-ip'];
    const forwarded = req.headers?.['x-forwarded-for'];
    const clientIp =
      (typeof cfIp === 'string' && cfIp.trim()) ||
      (typeof forwarded === 'string' && forwarded.split(',')[0].trim()) ||
      req.ip ||
      req.socket?.remoteAddress ||
      'unknown';

    const now = Date.now();
    let bucket = buckets.get(clientIp);
    if (!bucket || bucket.resetAt <= now) {
      if (!bucket && buckets.size >= maxBuckets) {
        const oldestKey = buckets.keys().next().value;
        if (oldestKey !== undefined) {
          buckets.delete(oldestKey);
        }
      }
      bucket = { count: 0, resetAt: now + windowMs };
      buckets.set(clientIp, bucket);
    }

    bucket.count += 1;
    res.setHeader('X-RateLimit-Limit', String(maxRequests));
    res.setHeader(
      'X-RateLimit-Remaining',
      String(Math.max(0, maxRequests - bucket.count)),
    );

    if (bucket.count > maxRequests) {
      res.status(429).json({
        statusCode: 429,
        message: 'Too Many Requests',
      });
      return;
    }

    next();
  });

  const corsOrigins = (process.env.CORS_ORIGINS ?? '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  app.enableCors({
    origin: corsOrigins.length > 0 ? corsOrigins : true,
    credentials: true,
  });
}
