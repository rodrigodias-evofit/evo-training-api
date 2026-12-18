import sharp, { type Metadata } from 'sharp';
import { AppError } from '../../../platform/errors/index.js';

// Um trabalho do libvips por vez e sem cache de imagem: a máquina tem pouca memória e o processo nunca guarda foto decifrada.
sharp.concurrency(1);
sharp.cache(false);

/** Limites da rota 88 (D-19). */
export const PIPELINE_LIMITS = { maxBytes: 10 * 1024 * 1024, maxPixels: 50_000_000, maxSide: 1600, quality: 82 } as const;

const tooLarge = () => new AppError('FILE_TOO_LARGE', 413);
const badType = () => new AppError('FILE_TYPE_INVALID', 415);

/**
 * Reprocessa a foto no servidor: o tipo vem dos bytes (o `Content-Type` do cliente é ignorado), a orientação do EXIF é aplicada,
 * o lado maior fica em até 1600 px e a saída é JPEG sem metadado (sem `withMetadata()`: EXIF, XMP, IPTC, local e perfil saem).
 */
export async function processImage(input: Buffer): Promise<{ jpeg: Buffer; width: number; height: number }> {
  if (input.length > PIPELINE_LIMITS.maxBytes) throw tooLarge();
  let meta: Metadata;
  try {
    meta = await sharp(input, { limitInputPixels: false }).metadata(); // só o cabeçalho: o limite de pixels é conferido logo abaixo
  } catch {
    throw badType();
  }
  if (!['jpeg', 'png', 'webp'].includes(meta.format ?? '')) throw badType();
  if (!meta.width || !meta.height) throw badType();
  if (meta.width * meta.height > PIPELINE_LIMITS.maxPixels) throw tooLarge();
  if ((meta.pages ?? 1) > 1) throw badType(); // WebP animado não é foto
  try {
    const { data, info } = await sharp(input, { limitInputPixels: PIPELINE_LIMITS.maxPixels, failOn: 'truncated' })
      .rotate()
      .resize(PIPELINE_LIMITS.maxSide, PIPELINE_LIMITS.maxSide, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: PIPELINE_LIMITS.quality, mozjpeg: false })
      .toBuffer({ resolveWithObject: true });
    return { jpeg: data, width: info.width, height: info.height };
  } catch (e) {
    throw /pixel limit/i.test(String(e)) ? tooLarge() : badType();
  }
}
