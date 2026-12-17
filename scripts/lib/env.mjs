// Lê .dev/secrets.env e monta as URLs de conexão, como scripts/dev-up.sh. Variável já definida vence.
// Nunca imprime valor.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('../..', import.meta.url).pathname;

export function readSecrets() {
  const f = join(root, '.dev', 'secrets.env');
  const out = {};
  if (!existsSync(f)) return out;
  for (const line of readFileSync(f, 'utf8').split('\n')) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

export function buildUrls(secrets = readSecrets(), db = 'evo_dev') {
  const host = '127.0.0.1:55432';
  const url = (user, pw) => (pw ? `postgresql://${user}:${pw}@${host}/${db}` : undefined);
  return {
    MIGRATION_DATABASE_URL: url('evo_migrator', secrets.EVO_MIGRATOR_PASSWORD),
    DATABASE_URL: url('app', secrets.EVO_APP_PASSWORD),
    OPS_DATABASE_URL: url('evo_ops', secrets.EVO_OPS_PASSWORD),
  };
}

/** Preenche process.env sem sobrescrever o que já existe. */
export function loadEnv() {
  const urls = buildUrls();
  for (const [k, v] of Object.entries(urls)) if (v && !process.env[k]) process.env[k] = v;
  return process.env;
}

/** Troca só o nome do banco numa URL. */
export function withDatabase(url, db) {
  const u = new URL(url);
  u.pathname = `/${db}`;
  return u.toString();
}
