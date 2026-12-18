// Imagens de teste da HIST-ET-023, geradas na hora com o sharp (nenhum arquivo de foto real no repositório).
import sharp from 'sharp';

/** JPEG com EXIF (orientação 6, bloco GPS e texto com "GPS"), XMP e perfil de cor. 300 × 200 antes de aplicar a orientação. */
export const jpegWithMetadata = (width = 300, height = 200): Promise<Buffer> =>
  sharp({ create: { width, height, channels: 3, background: '#c84' } })
    .withExif({ IFD0: { Make: 'Exemplo', ImageDescription: 'GPS local de exemplo' }, IFD3: { GPSLatitudeRef: 'S', GPSLatitude: '23/1 32/1 0/1' } })
    .withMetadata({ orientation: 6 })
    .withXmp('<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"/></x:xmpmeta>')
    .withIccProfile('p3')
    .jpeg({ quality: 90 })
    .toBuffer();

export const plain = (format: 'jpeg' | 'png' | 'webp' | 'gif', width = 64, height = 48): Promise<Buffer> =>
  sharp({ create: { width, height, channels: 3, background: '#3a7' } }).toFormat(format).toBuffer();

/** Marcadores de segmento do JPEG até o início da imagem (SOS). */
export function jpegMarkers(b: Buffer): number[] {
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
