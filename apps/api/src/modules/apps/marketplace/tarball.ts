import { gunzipSync } from 'node:zlib';

/** Reads one file out of a (gzipped) ustar tarball. npm packs everything under `package/`. */
export function readTarEntry(tgz: Buffer, wanted: (name: string) => boolean, maxBytes = 8_000_000): { name: string; data: Buffer } | null {
  const tar = gunzipSync(tgz, { maxOutputLength: 64_000_000 });
  let offset = 0;
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every((b) => b === 0)) return null;
    const nameRaw = header.subarray(0, 100).toString('utf8').replace(/\0.*$/, '');
    const prefix = header.subarray(345, 500).toString('utf8').replace(/\0.*$/, '');
    const name = prefix ? `${prefix}/${nameRaw}` : nameRaw;
    const size = parseInt(header.subarray(124, 136).toString('utf8').replace(/\0.*$/, '').trim() || '0', 8);
    const type = String.fromCharCode(header[156] ?? 48);
    offset += 512;
    if ((type === '0' || type === '\0') && wanted(name)) {
      if (size > maxBytes) throw new Error(`${name} is too large`);
      return { name, data: Buffer.from(tar.subarray(offset, offset + size)) };
    }
    offset += Math.ceil(size / 512) * 512;
  }
  return null;
}

/** Path-safety: entries must not escape the package root. */
export const isSafeEntry = (name: string): boolean => !name.split('/').includes('..') && !name.startsWith('/');
