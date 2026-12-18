import { createHash } from 'node:crypto';
import { zipSync, type Zippable } from 'fflate';
import type { ExportEntry } from '../../../platform/privacy/index.js';

export class ExportTooLarge extends Error {
  readonly code = 'EXPORT_TOO_LARGE';
}

export interface ZipFile { path: string; bytes: number; sha256: string }
export interface ZipResult { zip: Buffer; files: ZipFile[]; skipped: Array<{ path: string; reason: 'UNREADABLE' }> }

/** Texto de `leia-me.txt` (HIST-ET-027). */
export const readmeText = (date: string, contactEmail: string): string =>
  `Estes são os seus dados guardados no Evo Training, gerados em ${date}. A pasta dados traz seus registros em arquivos JSON. ` +
  `A pasta fotos traz as suas fotos. O arquivo manifest.json lista cada arquivo. Este pacote é só seu: não o envie a quem você não conhece. ` +
  `Dúvidas: ${contactEmail}.`;

const SAFE = /^[a-z0-9][a-z0-9._/-]{0,199}$/;

/**
 * Monta o ZIP da exportação: `dados/<path>.json`, `fotos/<path>`, `manifest.json` e `leia-me.txt`. As fotos (.jpg) entram sem compressão.
 * Soma dos arquivos acima de `maxBytes`: lança ExportTooLarge antes de montar. Foto que não abre entra em `skipped` (UNREADABLE).
 * Caminho fora do formato (`..`, absoluto, maiúscula, espaço, repetido) é erro de programa: o participante monta o caminho.
 */
export async function buildExportZip(
  entries: AsyncIterable<ExportEntry>,
  meta: { userId: string; generatedAt: Date; contactEmail: string; maxBytes: number },
): Promise<ZipResult> {
  const out: Zippable = {};
  const files: ZipFile[] = [];
  const skipped: ZipResult['skipped'] = [];
  let total = 0;
  const add = (path: string, bytes: Buffer, store: boolean) => {
    // `//` só aparece quando o participante manda caminho absoluto (`dados/` + `/etc/...`): também é recusado.
    if (!SAFE.test(path) || path.includes('..') || path.includes('//') || path in out) throw new Error('EXPORT_PATH_INVALID');
    total += bytes.length;
    if (total > meta.maxBytes) throw new ExportTooLarge();
    out[path] = store ? [new Uint8Array(bytes), { level: 0 }] : new Uint8Array(bytes);
    files.push({ path, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
  };
  for await (const e of entries) {
    if ('kind' in e) {
      const path = `fotos/${e.path}`;
      let bytes: Buffer;
      try {
        bytes = await e.read();
      } catch {
        skipped.push({ path, reason: 'UNREADABLE' });
        continue;
      }
      add(path, bytes, true);
    } else {
      add(`dados/${e.path}.json`, Buffer.from(JSON.stringify(e.json, null, 2), 'utf8'), false);
    }
  }
  const generatedAt = meta.generatedAt.toISOString();
  add('leia-me.txt', Buffer.from(readmeText(generatedAt.slice(0, 10).split('-').reverse().join('/'), meta.contactEmail), 'utf8'), false);
  const manifest = { version: 1, generatedAt, userId: meta.userId, files: [...files], skipped };
  add('manifest.json', Buffer.from(JSON.stringify(manifest, null, 2), 'utf8'), false);
  return { zip: Buffer.from(zipSync(out, { level: 6 })), files, skipped };
}
