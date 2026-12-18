// HIST-ET-023, critério 13 (parte estática): nenhum caminho de saída (IA, PDF, e-mail) importa `media` ou cita a tabela `photos`; o e-mail não tem anexo.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = new URL('../..', import.meta.url).pathname;
function* walk(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else if (/\.ts$/.test(name) && !name.endsWith('.spec.ts')) yield p;
  }
}
const EGRESS = ['src/modules/ai', 'src/modules/pdf', 'src/platform/mail'];
const files = EGRESS.flatMap((d) => [...walk(join(ROOT, d))]).map((p) => ({ rel: relative(ROOT, p), src: readFileSync(p, 'utf8') }));

describe('foto não sai por IA, PDF nem e-mail', () => {
  it('nenhum arquivo de saída importa o módulo media', () => {
    const bad: string[] = [];
    for (const f of files) for (const m of f.src.matchAll(/from '(\.[^']+)'/g)) {
      const target = relative(ROOT, resolve(dirname(join(ROOT, f.rel)), m[1]!));
      if (target.startsWith('src/modules/media')) bad.push(f.rel);
    }
    expect(files.length).toBeGreaterThan(10);
    expect(bad).toEqual([]);
  });
  it('nenhum arquivo de saída cita a tabela photos, storage_key ou PhotoService', () => {
    expect(files.filter((f) => /\bphotos\b|storage_key.*photos|PhotoService/.test(f.src)).map((f) => f.rel)).toEqual([]);
  });
  it('a mensagem de e-mail tem só destinatário, assunto e texto (sem anexo)', () => {
    const mail = readFileSync(join(ROOT, 'src/platform/mail/mail.ts'), 'utf8');
    const body = /export interface MailMessage \{([^}]*)\}/.exec(mail)![1]!;
    expect(body.match(/^\s*(\w+)\??:/gm)!.map((s) => s.trim().replace(/\??:$/, ''))).toEqual(['to', 'subject', 'text']);
    expect(/attach/i.test(mail)).toBe(false);
  });
});
