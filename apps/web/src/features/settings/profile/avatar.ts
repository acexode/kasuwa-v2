/** Largest data URL we keep (the API accepts up to ~130 KB; stay well under). */
export const AVATAR_MAX_CHARS = 90_000;
export const AVATAR_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

/** Square centre-crop. Pure maths, exported for tests. */
export function cropSquare(w: number, h: number): { sx: number; sy: number; side: number } {
  const side = Math.min(w, h);
  return { sx: Math.floor((w - side) / 2), sy: Math.floor((h - side) / 2), side };
}

/** Resizes a picked image to a 192px square JPEG data URL, lowering quality until it fits the size cap. */
export async function fileToAvatar(file: File, size = 192): Promise<string> {
  if (!AVATAR_TYPES.includes(file.type)) throw new Error('type');
  const bmp = await createImageBitmap(file);
  const { sx, sy, side } = cropSquare(bmp.width, bmp.height);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas');
  ctx.drawImage(bmp, sx, sy, side, side, 0, 0, size, size);
  for (const q of [0.9, 0.75, 0.6, 0.45]) {
    const url = canvas.toDataURL('image/jpeg', q);
    if (url.length <= AVATAR_MAX_CHARS) return url;
  }
  throw new Error('size');
}
