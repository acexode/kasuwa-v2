import { createHmac, timingSafeEqual } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import type { Readable } from 'node:stream';

/** Final-object storage. Chunked uploads are spooled locally by `FilesService`, then `put` once complete. */
export type StorageDriver = {
  put(key: string, data: Buffer, mimeType: string): Promise<void>;
  get(key: string): Promise<Readable>;
  delete(key: string): Promise<void>;
  exists(key: string): Promise<boolean>;
  /**
   * A short-lived download URL when the driver can issue one itself (S3 presign). Drivers that cannot
   * return null and downloads go through the API's signed `/files/download` route.
   */
  presignedUrl(key: string, opts: { expiresInSeconds: number; fileName: string }): Promise<string | null>;
};

export const STORAGE_DRIVER = Symbol('STORAGE_DRIVER');

/** Dev driver: files under a root directory. Keys are tenant-prefixed by the caller and never trusted as paths. */
export class LocalDiskStorage implements StorageDriver {
  private readonly root: string;
  constructor(root: string) {
    this.root = resolve(root);
  }
  private path(key: string): string {
    const p = resolve(join(this.root, key));
    if (p !== this.root && !p.startsWith(this.root + sep)) throw new Error('Invalid storage key');
    return p;
  }
  async put(key: string, data: Buffer): Promise<void> {
    const p = this.path(key);
    await mkdir(dirname(p), { recursive: true });
    await writeFile(p, data);
  }
  async get(key: string): Promise<Readable> {
    return createReadStream(this.path(key));
  }
  async delete(key: string): Promise<void> {
    await rm(this.path(key), { force: true });
  }
  async exists(key: string): Promise<boolean> {
    return stat(this.path(key)).then(() => true, () => false);
  }
  async presignedUrl(): Promise<string | null> {
    return null;
  }
}

export type S3Options = { bucket: string; region: string; endpoint?: string; accessKeyId?: string; secretAccessKey?: string; forcePathStyle?: boolean };

/** S3 / S3-compatible (MinIO, R2). SDK is imported lazily so the dev server does not load it. */
export class S3Storage implements StorageDriver {
  private clientPromise?: Promise<import('@aws-sdk/client-s3').S3Client>;
  constructor(private readonly opts: S3Options) {}
  private async sdk() {
    return import('@aws-sdk/client-s3');
  }
  private async client() {
    this.clientPromise ??= this.sdk().then(({ S3Client }) => new S3Client({
      region: this.opts.region,
      endpoint: this.opts.endpoint,
      forcePathStyle: this.opts.forcePathStyle,
      credentials: this.opts.accessKeyId && this.opts.secretAccessKey ? { accessKeyId: this.opts.accessKeyId, secretAccessKey: this.opts.secretAccessKey } : undefined,
    }));
    return this.clientPromise;
  }
  async put(key: string, data: Buffer, mimeType: string): Promise<void> {
    const { PutObjectCommand } = await this.sdk();
    await (await this.client()).send(new PutObjectCommand({ Bucket: this.opts.bucket, Key: key, Body: data, ContentType: mimeType }));
  }
  async get(key: string): Promise<Readable> {
    const { GetObjectCommand } = await this.sdk();
    const r = await (await this.client()).send(new GetObjectCommand({ Bucket: this.opts.bucket, Key: key }));
    return r.Body as Readable;
  }
  async delete(key: string): Promise<void> {
    const { DeleteObjectCommand } = await this.sdk();
    await (await this.client()).send(new DeleteObjectCommand({ Bucket: this.opts.bucket, Key: key }));
  }
  async exists(key: string): Promise<boolean> {
    const { HeadObjectCommand } = await this.sdk();
    return (await this.client()).send(new HeadObjectCommand({ Bucket: this.opts.bucket, Key: key })).then(() => true, () => false);
  }
  async presignedUrl(key: string, o: { expiresInSeconds: number; fileName: string }): Promise<string> {
    const { GetObjectCommand } = await this.sdk();
    const { getSignedUrl } = await import('@aws-sdk/s3-request-presigner');
    return getSignedUrl(await this.client(), new GetObjectCommand({
      Bucket: this.opts.bucket, Key: key,
      ResponseContentDisposition: `attachment; filename="${o.fileName.replace(/["\\\r\n]/g, '_')}"`,
    }), { expiresIn: o.expiresInSeconds });
  }
}

/** HMAC-signed, expiring token for the API-served download route (`fileId.expiresAt.signature`). */
export function signDownloadToken(secret: string, fileId: string, expiresAtMs: number): string {
  const sig = createHmac('sha256', secret).update(`${fileId}.${expiresAtMs}`).digest('base64url');
  return `${fileId}.${expiresAtMs}.${sig}`;
}

export function verifyDownloadToken(secret: string, token: string, nowMs: number = Date.now()): { fileId: string } | null {
  const [fileId, exp, sig] = token.split('.');
  if (!fileId || !exp || !sig) return null;
  const expected = createHmac('sha256', secret).update(`${fileId}.${exp}`).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  if (Number(exp) < nowMs) return null;
  return { fileId };
}
