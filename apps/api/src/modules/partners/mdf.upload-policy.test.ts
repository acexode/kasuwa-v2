import { describe, expect, it } from 'vitest';
import { MDF_PROOF_TYPES, MDF_UPLOADS_PER_HOUR } from './mdf.service';

describe('MDF proof upload policy', () => {
  it('allows photos, PDFs and office documents', () => {
    for (const t of ['image/jpeg', 'image/png', 'application/pdf', 'text/csv']) expect(MDF_PROOF_TYPES.has(t)).toBe(true);
  });
  it('refuses anything that can carry script or unpack', () => {
    for (const t of ['text/html', 'image/svg+xml', 'application/zip', 'application/json', 'video/mp4', 'application/octet-stream']) expect(MDF_PROOF_TYPES.has(t)).toBe(false);
  });
  it('caps uploads per user per hour', () => {
    expect(MDF_UPLOADS_PER_HOUR).toBeGreaterThan(0);
    expect(MDF_UPLOADS_PER_HOUR).toBeLessThanOrEqual(100);
  });
});
