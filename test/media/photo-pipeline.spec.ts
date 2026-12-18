// HIST-ET-023, critérios 1 e 2: o servidor reprocessa a foto (sem metadado, orientação aplicada, até 1600 px, sempre JPEG) e recusa o que passa dos limites.
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { processImage } from '../../src/modules/media/app/photo-pipeline.js';
import { jpegMarkers, jpegWithMetadata, plain } from './images.js';

const code = async (p: Promise<unknown>): Promise<string> => {
  try { await p; return 'ok'; } catch (e) { return (e as { code?: string }).code ?? String(e); }
};

describe('processImage', () => {
  it('JPEG com EXIF (GPS, orientação 6), XMP e perfil de cor sai sem APP1, APP13, "Exif", "xmpmeta" e "GPS", com a orientação aplicada', async () => {
    const input = await jpegWithMetadata();
    for (const s of ['Exif', 'xmpmeta', 'GPS']) expect(input.includes(s), `entrada tem ${s}`).toBe(true); // a entrada tem o que precisa sair
    const { jpeg, width, height } = await processImage(input);
    const markers = jpegMarkers(jpeg);
    expect(markers).not.toContain(0xe1); // APP1: EXIF e XMP
    expect(markers).not.toContain(0xed); // APP13: IPTC
    for (const s of ['Exif', 'xmpmeta', 'GPS']) expect(jpeg.includes(s), `saída tem ${s}`).toBe(false);
    expect([width, height]).toEqual([200, 300]); // orientação 6: largura e altura trocadas
    const meta = await sharp(jpeg).metadata();
    expect([meta.format, meta.width, meta.height, meta.exif, meta.xmp, meta.orientation]).toEqual(['jpeg', 200, 300, undefined, undefined, undefined]);
  });

  it('o lado maior fica em até 1600 px; imagem menor não aumenta', async () => {
    const big = await processImage(await plain('jpeg', 4000, 1000));
    expect([big.width, big.height]).toEqual([1600, 400]);
    const small = await processImage(await plain('jpeg', 640, 480));
    expect([small.width, small.height]).toEqual([640, 480]);
  });

  it('PNG e WebP viram JPEG', async () => {
    for (const f of ['png', 'webp'] as const) {
      const { jpeg } = await processImage(await plain(f));
      expect(jpeg.subarray(0, 3).toString('hex')).toBe('ffd8ff');
      expect((await sharp(jpeg).metadata()).format).toBe('jpeg');
    }
  });

  it('10 MB + 1 byte: FILE_TOO_LARGE, antes de decodificar', async () => {
    expect(await code(processImage(Buffer.alloc(10 * 1024 * 1024 + 1, 0xff)))).toBe('FILE_TOO_LARGE');
  });

  it('7.100 × 7.100 (50,4 MP): FILE_TOO_LARGE', async () => {
    const huge = await sharp({ create: { width: 7100, height: 7100, channels: 3, background: '#000' } }).jpeg({ quality: 30 }).toBuffer();
    expect(await code(processImage(huge))).toBe('FILE_TOO_LARGE');
  });

  it('7.000 × 7.000: aceita, com pico de memória do processo menos de 400 MB acima do inicial (TP-10)', async () => {
    const input = await sharp({ create: { width: 7000, height: 7000, channels: 3, background: '#246' } }).jpeg({ quality: 30 }).toBuffer();
    global.gc?.();
    const base = process.memoryUsage().rss;
    let peak = base;
    const timer = setInterval(() => { peak = Math.max(peak, process.memoryUsage().rss); }, 5);
    const out = await processImage(input);
    clearInterval(timer);
    peak = Math.max(peak, process.memoryUsage().rss);
    expect([out.width, out.height]).toEqual([1600, 1600]);
    expect((peak - base) / (1024 * 1024)).toBeLessThan(400);
  });

  it('texto com nome de JPEG, GIF e imagem truncada: FILE_TYPE_INVALID', async () => {
    expect(await code(processImage(Buffer.from('isto não é uma imagem, só texto de exemplo')))).toBe('FILE_TYPE_INVALID');
    expect(await code(processImage(await plain('gif')))).toBe('FILE_TYPE_INVALID');
    const whole = await sharp({ create: { width: 800, height: 600, channels: 3, background: '#951' } }).jpeg().toBuffer();
    expect(await code(processImage(whole.subarray(0, Math.floor(whole.length / 2))))).toBe('FILE_TYPE_INVALID');
  });
});
