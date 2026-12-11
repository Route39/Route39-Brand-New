// common/storage/s3.storage.ts
import { Injectable } from '@nestjs/common';
import { S3Client, PutObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { StoragePort } from './storage.port';
import { Readable } from 'stream';

@Injectable()
export class S3Storage implements StoragePort {
  private s3 = new S3Client({
    region: process.env.AWS_REGION || 'us-east-1',
    // DigitalOcean Spaces endpoint, e.g. https://blr1.digitaloceanspaces.com
    endpoint: process.env.AWS_S3_ENDPOINT || undefined,
    credentials: process.env.AWS_ACCESS_KEY_ID
      ? {
          accessKeyId: process.env.AWS_ACCESS_KEY_ID,
          secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY!,
        }
      : undefined,
  }); // region/creds from env/role

  // Private bucket for driver documents (licence, Aadhaar, RC)
  private privateBucket = process.env.AWS_S3_PRIVATE_BUCKET ?? '';

  constructor(
    private bucket = process.env.AWS_S3_BUCKET!,
    private cacheControl = process.env.AWS_S3_CACHE_CONTROL ??
      'public, max-age=31536000, immutable',
  ) {}

  async putObject({
    key,
    body,
    contentType,
    cacheControl,
    private: isPrivate,
  }: {
    key: string;
    body: Buffer | Readable;
    contentType?: string;
    cacheControl?: string;
    private?: boolean;
  }): Promise<void> {
    if (isPrivate && !this.privateBucket) throw new Error('AWS_S3_PRIVATE_BUCKET is not set');
    await this.s3.send(
      new PutObjectCommand({
        Bucket: isPrivate ? this.privateBucket : this.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
        CacheControl: isPrivate ? 'private, no-store' : cacheControl ?? this.cacheControl,
        // Spaces objects are private by default; set AWS_S3_ACL=public-read
        ...(!isPrivate && process.env.AWS_S3_ACL ? { ACL: process.env.AWS_S3_ACL as 'public-read' } : {}),
        // ServerSideEncryption: 'AES256', // or KMS if required
      }),
    );
  }

  publicPathFor(key: string): string {
    // Keep returning /uploads/... so Nginx can 302/proxy to your CDN/S3 as you configure there
    return `/${key}`.replace(/^\/?uploads\//, '/uploads/');
  }

  async signedUrlFor(key: string, expiresInSec = 600): Promise<string> {
    return getSignedUrl(this.s3, new GetObjectCommand({ Bucket: this.privateBucket, Key: key }), { expiresIn: expiresInSec });
  }
}
