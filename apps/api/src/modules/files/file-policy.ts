/** Upload policy: MIME allowlist, size limits, filename hygiene and image compression. */

export const UPLOAD_FILE_FLAG = 'UPLOAD_FILE';
export const DOWNLOAD_FILE_FLAG = 'DOWNLOAD_FILE';

/** SVG and HTML are deliberately absent: both can carry script and are served from our origin. */
export const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif',
  'application/pdf', 'text/plain', 'text/csv', 'text/markdown', 'application/json',
  'application/zip',
  'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint', 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'audio/mpeg', 'audio/wav', 'audio/ogg', 'audio/mp4', 'video/mp4', 'video/webm',
]);

export const DEFAULT_MAX_FILE_BYTES = 25 * 1024 * 1024;

export type PolicyOptions = { maxBytes?: number; allowedMime?: Set<string> };

export function checkUpload(name: string, mimeType: string, size: number, opts: PolicyOptions = {}): string | null {
  const allowed = opts.allowedMime ?? ALLOWED_MIME_TYPES;
  const max = opts.maxBytes ?? DEFAULT_MAX_FILE_BYTES;
  if (!name.trim()) return 'File name is required';
  if (!allowed.has(mimeType.toLowerCase())) return `File type ${mimeType} is not allowed`;
  if (!Number.isFinite(size) || size <= 0) return 'File is empty';
  if (size > max) return `File is larger than the ${Math.floor(max / 1024 / 1024)} MB limit`;
  return null;
}

/** Strips path parts and control characters; keeps the extension. */
export function sanitiseFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  // eslint-disable-next-line no-control-regex
  const cleaned = base.replace(/[\u0000-\u001f"<>|:*?]/g, '_').replace(/^\.+/, '').trim();
  return (cleaned || 'file').slice(0, 200);
}

/** Magic-byte sniff for the image types we recompress, so a renamed file cannot pose as an image. */
export function sniffImageType(buf: Buffer): string | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length >= 12 && buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP') return 'image/webp';
  return null;
}

export type CompressOptions = { maxDimension?: number; minBytes?: number; quality?: number };

/**
 * Recompresses large JPEG/PNG/WebP images (resize to `maxDimension`, strip metadata). Anything else, small images,
 * or a result that is not smaller is returned unchanged. Never throws: compression is an optimisation.
 */
export async function compressImage(data: Buffer, mimeType: string, opts: CompressOptions = {}): Promise<{ data: Buffer; mimeType: string; compressed: boolean }> {
  const { maxDimension = 2560, minBytes = 200 * 1024, quality = 82 } = opts;
  const sniffed = sniffImageType(data);
  if (!sniffed || data.length < minBytes) return { data, mimeType, compressed: false };
  try {
    const sharp = (await import('sharp')).default;
    let img = sharp(data, { failOn: 'none' }).rotate().resize({ width: maxDimension, height: maxDimension, fit: 'inside', withoutEnlargement: true });
    img = sniffed === 'image/png' ? img.png({ compressionLevel: 9, palette: true }) : sniffed === 'image/webp' ? img.webp({ quality }) : img.jpeg({ quality, mozjpeg: true });
    const out = await img.toBuffer();
    return out.length < data.length ? { data: out, mimeType: sniffed, compressed: true } : { data, mimeType, compressed: false };
  } catch {
    return { data, mimeType, compressed: false };
  }
}
