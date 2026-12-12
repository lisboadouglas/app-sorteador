import sharp from 'sharp';
import { AppError } from '../../lib/errors.js';

export const MAX_INPUT_PIXELS = 40_000_000;
export const MAX_WIDTH = 1280;

const unsupported = () => new AppError(415, 'unsupported_image', 'Envie uma imagem JPEG, PNG ou WebP');

/** True only when the leading bytes are a real JPEG, PNG or WebP signature. */
export function hasImageMagicBytes(buf: Buffer): boolean {
  if (buf.length < 12) return false;
  const jpeg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  const png = buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const webp = buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP';
  return jpeg || png || webp;
}

/** Validates and re-encodes: EXIF-orient, strip metadata, max width 1280, WebP q80. */
export async function processPhoto(input: Buffer): Promise<Buffer> {
  if (!hasImageMagicBytes(input)) throw unsupported();
  try {
    return await sharp(input, { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error', autoOrient: true })
      .resize({ width: MAX_WIDTH, withoutEnlargement: true })
      .webp({ quality: 80 })
      .toBuffer(); // sharp drops all metadata (EXIF/ICC/XMP) unless asked to keep it
  } catch {
    throw unsupported();
  }
}
