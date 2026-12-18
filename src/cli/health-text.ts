import type { INestApplicationContext } from '@nestjs/common';
import { HEALTH_TEXT_FIELDS, HealthText, healthTextRing, textKeyVersion, type HealthTextField, type KeyRing } from '../platform/crypto/index.js';
import { Db, GateService } from '../platform/db/index.js';
import type { CliCommand } from './command.js';
import { HealthTextRepository } from './health-text.repository.js';

const BATCH = 200;
const FIRST_ID = '00000000-0000-0000-0000-000000000000';

interface Page {
  seen: number;
  last: string | null;
}
type Step = (repo: HealthTextRepository, text: HealthText, f: HealthTextField, after: string) => Promise<Page>;

/**
 * Percorre todas as equipes (ativas e desativadas: `gate_sweep_tenants`), cada campo de `HEALTH_TEXT_FIELDS`, em lotes de 200 por transação,
 * em ordem de id. Roda com o papel `app` e a equipe no contexto: a RLS limita cada lote à equipe, e o dado associado usa a mesma equipe.
 */
async function sweep(app: INestApplicationContext, fields: readonly HealthTextField[], step: Step, text: HealthText = app.get(HealthText)): Promise<void> {
  const db = app.get(Db);
  const repo = new HealthTextRepository(db);
  for (const team of await app.get(GateService).sweepTenants()) {
    for (const f of fields) {
      for (let after = FIRST_ID; ; ) {
        const p = await db.asTenant(team.id, () => db.transaction(() => step(repo, text, f, after)));
        if (p.seen < BATCH || !p.last) break;
        after = p.last;
      }
    }
  }
}

/** Campos cuja coluna de texto puro ainda existe (entre a 031 e a 032, ou depois da descida da 032). */
async function fieldsWithPlain(app: INestApplicationContext): Promise<HealthTextField[]> {
  const db = app.get(Db);
  const repo = new HealthTextRepository(db);
  const team = (await app.get(GateService).sweepTenants())[0];
  if (!team) return [];
  const out: HealthTextField[] = [];
  for (const f of HEALTH_TEXT_FIELDS) if (await db.asTenant(team.id, () => db.transaction(() => repo.hasPlain(f)))) out.push(f);
  return out;
}

export interface BackfillResult {
  /** Linhas cifradas nesta rodada. */
  encrypted: number;
  /** Linhas com texto puro conferidas contra a versão cifrada. */
  checked: number;
  /** Linhas sem versão cifrada ou cuja versão cifrada não abre ou não bate com o texto puro. */
  bad: number;
  /** `false`: as colunas de texto puro já não existem (032 aplicada). */
  plainColumns: boolean;
}

/** Cifra o texto puro antigo e confere cada linha. Rodar de novo é inofensivo: só cifra o que falta. */
export async function encryptBackfill(app: INestApplicationContext): Promise<BackfillResult> {
  const fields = await fieldsWithPlain(app);
  const r: BackfillResult = { encrypted: 0, checked: 0, bad: 0, plainColumns: fields.length > 0 };
  if (!fields.length) return r;
  await sweep(app, fields, async (repo, text, f, after) => {
    const rows = await repo.pendingEncrypt(f, after, BATCH);
    for (const row of rows) r.encrypted += await repo.setEnc(f, row.id, row.plain, text.seal(f.table, f.plain, row.id, row.plain));
    return { seen: rows.length, last: rows.at(-1)?.id ?? null };
  });
  await sweep(app, fields, async (repo, text, f, after) => {
    const rows = await repo.toVerify(f, after, BATCH);
    for (const row of rows) {
      r.checked++;
      let opened: string | null = null;
      try {
        opened = text.open(f.table, f.plain, row.id, row.enc);
      } catch {
        opened = null;
      }
      if (opened !== row.plain) r.bad++;
    }
    return { seen: rows.length, last: rows.at(-1)?.id ?? null };
  });
  return r;
}

/**
 * Rotação: abre com a versão gravada e cifra de novo com a versão atual do anel mestre dado (o mesmo que `keys:rewrap` lê do ambiente).
 * Valor que não abre conta em `failed` e fica como está.
 */
export async function rewrapHealthText(app: INestApplicationContext, master: KeyRing): Promise<{ done: number; failed: number }> {
  const cipher = new HealthText(healthTextRing(master));
  const out = { done: 0, failed: 0 };
  await sweep(app, HEALTH_TEXT_FIELDS, async (repo, text, f, after) => {
    const rows = await repo.staleVersion(f, text.currentVersion, after, BATCH);
    for (const row of rows) {
      let next: Buffer;
      try {
        if (textKeyVersion(row.enc) === text.currentVersion) continue;
        next = text.seal(f.table, f.plain, row.id, text.open(f.table, f.plain, row.id, row.enc)!);
      } catch {
        out.failed++;
        continue;
      }
      out.done += await repo.replaceEnc(f, row.id, row.enc, next);
    }
    return { seen: rows.length, last: rows.at(-1)?.id ?? null };
  }, cipher);
  return out;
}

/** Volta de versão: devolve o texto às colunas de texto puro (só depois da descida da 032). */
export async function decryptRollback(app: INestApplicationContext, write: boolean): Promise<{ restored: number; failed: number; plainColumns: boolean }> {
  const fields = await fieldsWithPlain(app);
  const out = { restored: 0, failed: 0, plainColumns: fields.length === HEALTH_TEXT_FIELDS.length };
  if (!out.plainColumns) return out;
  await sweep(app, fields, async (repo, text, f, after) => {
    const rows = await repo.toRestore(f, after, BATCH);
    for (const row of rows) {
      let plain: string;
      try {
        plain = text.open(f.table, f.plain, row.id, row.enc)!;
      } catch {
        out.failed++;
        continue;
      }
      out.restored += write ? await repo.setPlain(f, row.id, plain) : 1;
    }
    // Sem `write`, nada muda: a próxima página começa depois da última linha lida.
    return { seen: rows.length, last: rows.at(-1)?.id ?? null };
  });
  return out;
}

export const healthEncryptBackfill: CliCommand = {
  name: 'health:encrypt-backfill',
  description: 'Cifra o texto livre de saúde antigo (lesão, dor, nota da sessão, refeição, alimentos) e confere cada linha; rode entre as migrações 031 e 032',
  role: 'app',
  async run(_args: string[], app: INestApplicationContext): Promise<number> {
    const r = await encryptBackfill(app);
    if (!r.plainColumns) {
      console.log('Nada a cifrar: as colunas de texto puro já foram apagadas (migração 032) ou não há equipe.');
      return 0;
    }
    console.log(`Linhas cifradas agora: ${r.encrypted}. Linhas conferidas: ${r.checked}. Com problema: ${r.bad}.`);
    if (r.bad > 0) {
      console.error('Há linhas sem cifra ou com cifra que não confere. Não aplique a migração 032. Rode o comando de novo e confira a chave (PHOTO_MASTER_KEY).');
      return 1;
    }
    console.log('Tudo conferido. Pode aplicar a migração 032 (prisma migrate deploy).');
    return 0;
  },
};

export const healthDecryptRollback: CliCommand = {
  name: 'health:decrypt-rollback',
  description: 'Volta de versão: devolve o texto de saúde às colunas de texto puro depois da descida da 032 (--confirm grava)',
  role: 'app',
  async run(args: string[], app: INestApplicationContext): Promise<number> {
    const write = args.includes('--confirm');
    const r = await decryptRollback(app, write);
    if (!r.plainColumns) {
      console.error('As colunas de texto puro não existem. Desça antes a migração 032 (docs/rollback.md, seção 11).');
      return 1;
    }
    console.log(`${write ? 'Linhas devolvidas ao texto puro' : 'Linhas a devolver'}: ${r.restored}. Valores que não abriram: ${r.failed}.`);
    if (!write) {
      console.error('Nada foi gravado. Este passo grava dado de saúde em texto puro: rode de novo com --confirm só durante a volta de versão.');
      return 1;
    }
    return r.failed === 0 ? 0 : 1;
  },
};
