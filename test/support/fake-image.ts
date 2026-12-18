// Imagens fictícias dos testes da HIST-ET-024, geradas por código com o sharp (cor e degradê). Nenhuma foto real entra no repositório:
// test/nutrition/analysis/no-real-photo-by-default.spec.ts reprova qualquer arquivo de imagem em test/, prisma/seed/ e contract/.
import sharp from 'sharp';

/** JPEG de cor lisa. */
export const solidJpeg = (width = 96, height = 64, background = '#d9a441'): Promise<Buffer> =>
  sharp({ create: { width, height, channels: 3, background } }).jpeg({ quality: 85 }).toBuffer();

/** JPEG com degradê horizontal (vermelho) e vertical (verde): parece um "prato" sem ser foto de nada. */
export function gradientJpeg(width = 120, height = 80): Promise<Buffer> {
  const raw = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3;
      raw[i] = Math.round((x / Math.max(1, width - 1)) * 255);
      raw[i + 1] = Math.round((y / Math.max(1, height - 1)) * 255);
      raw[i + 2] = 96;
    }
  }
  return sharp(raw, { raw: { width, height, channels: 3 } }).jpeg({ quality: 85 }).toBuffer();
}

/** JPEG com EXIF e XMP (APP1) e com a orientação marcada: serve para provar que o metadado nunca chega à IA. */
export const jpegWithExif = (width = 120, height = 80): Promise<Buffer> =>
  sharp({ create: { width, height, channels: 3, background: '#7a5' } })
    .withExif({ IFD0: { Make: 'Exemplo', ImageDescription: 'Imagem fictícia' } })
    .withMetadata({ orientation: 6 })
    .jpeg({ quality: 85 })
    .toBuffer();

/** Marcadores de segmento do JPEG até o início da imagem (SOS). */
export function jpegSegments(b: Buffer): number[] {
  const out: number[] = [];
  let i = 2;
  while (i + 4 <= b.length && b[i] === 0xff) {
    const marker = b[i + 1]!;
    out.push(marker);
    if (marker === 0xda) break;
    i += 2 + b.readUInt16BE(i + 2);
  }
  return out;
}
