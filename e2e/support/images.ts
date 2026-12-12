import sharp from 'sharp';

export interface Fixture {
  name: string;
  mimeType: string;
  buffer: Buffer;
}

export async function pngFixture(seed: number): Promise<Fixture> {
  const buffer = await sharp({ create: { width: 120, height: 90, channels: 3, background: { r: (seed * 53) % 256, g: 80, b: 160 } } })
    .png()
    .toBuffer();
  return { name: `foto-${seed}.png`, mimeType: 'image/png', buffer };
}

export async function jpegFixture(seed: number): Promise<Fixture> {
  const buffer = await sharp({ create: { width: 200, height: 150, channels: 3, background: { r: 200, g: (seed * 71) % 256, b: 60 } } })
    .jpeg()
    .toBuffer();
  return { name: `foto-${seed}.jpg`, mimeType: 'image/jpeg', buffer };
}
