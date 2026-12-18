// Mesmo comportamento de scripts/lib/env.mjs, para os testes. Nunca imprime valor.
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = new URL('../..', import.meta.url).pathname;

export function readSecrets(): Record<string, string> {
  const f = join(root, '.dev', 'secrets.env');
  const out: Record<string, string> = {};
  if (!existsSync(f)) return out;
  for (const line of readFileSync(f, 'utf8').split('\n')) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) out[m[1]!] = m[2]!;
  }
  return out;
}

export interface Urls {
  migrator: string;
  app: string;
  ops: string;
}

export function baseUrls(db = 'evo_dev'): Urls {
  const s = { ...readSecrets(), ...process.env };
  const need = (k: string) => {
    const v = s[k];
    if (!v) throw new Error(`${k} ausente: rode scripts/dev-up.sh`);
    return v;
  };
  const u = (user: string, pw: string) => `postgresql://${user}:${pw}@127.0.0.1:55432/${db}`;
  return {
    migrator: u('evo_migrator', need('EVO_MIGRATOR_PASSWORD')),
    app: u('app', need('EVO_APP_PASSWORD')),
    ops: u('evo_ops', need('EVO_OPS_PASSWORD')),
  };
}

export function withDatabase(url: string, db: string): string {
  const u = new URL(url);
  u.pathname = `/${db}`;
  return u.toString();
}

/** Chave fixa de teste (só vale para bancos de teste). */
export const TEST_AUTH_HMAC_KEY = 'chave-hmac-so-para-testes-0123456789abcdef';
process.env.AUTH_HMAC_KEY ??= TEST_AUTH_HMAC_KEY;
export const TEST_WEB_SHARED_SECRET = 'segredo-da-web-so-para-testes-0123456789abcdef';

// HIST-ET-023: chave mestra das fotos e segredo do link, aleatórios a cada execução (nunca impressos nem gravados em arquivo).
// O armazenamento de teste vai para uma pasta temporária do processo, e não para .dev/storage.
process.env.PHOTO_MASTER_KEY ??= randomBytes(32).toString('base64');
process.env.PHOTO_LINK_SECRET ??= randomBytes(32).toString('hex');
process.env.STORAGE_DIR ??= join(tmpdir(), `evo-test-storage-${process.pid}`);

// HIST-ET-027: contato do aviso de privacidade (o módulo recusa a partida sem o e-mail). Valor fictício.
process.env.PRIVACY_CONTACT_EMAIL ??= 'privacidade@exemplo.test';
process.env.PRIVACY_CONTACT_NAME ??= 'Contato Exemplo';
