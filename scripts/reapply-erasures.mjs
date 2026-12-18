#!/usr/bin/env node
// Reaplica apagamentos de conta depois de restaurar um backup (HIST-ET-028, L-50 e L-66). Roteiro humano: docs/rollback.md, seção 9.
//
// Uso:
//   node scripts/reapply-erasures.mjs --export-ledger <arquivo.json>      no banco VIVO, ANTES de restaurar; só lê
//   node scripts/reapply-erasures.mjs --ledger <arquivo.json>             DEPOIS de restaurar; modo seco, só lista
//   node scripts/reapply-erasures.mjs --ledger <arquivo.json> --confirm   recoloca o pedido e enfileira `privacy.erase`
//
// O livro guarda só `id`, `tenant_id`, `user_id` e `completed_at` dos pedidos `done` (nenhum nome, e-mail, `cleanup` nem texto livre).
// Um backup mais antigo que o pedido perde a linha de `deletion_requests`; por isso o livro fica fora do banco.
//
// Conexão: só REAPPLY_DATABASE_URL (papel `app`). Sem ela, a do `.dev/secrets.env` (banco local de desenvolvimento).
// DATABASE_URL do ambiente NUNCA é usada: num servidor ela aponta para o banco vivo, e este script precisa de alvo explícito.
// Antes de qualquer leitura ou escrita, o script mostra o host e o banco (sem usuário nem senha).
// O papel `app` lê cada equipe dentro de uma transação com `app.tenant_id` (a RLS vale); `evo_ops` não lê tabelas de equipe (L-120).
// As equipes vêm de `gate_active_tenants()`: pedido de equipe suspensa não entra no livro.
// Em produção, só com a aprovação do dono (docs/rollback.md, seção 8).
import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import pg from 'pg';
import { PgBoss } from 'pg-boss';
import { buildUrls } from './lib/env.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const LEDGER_KEYS = ['id', 'tenant_id', 'user_id', 'completed_at'];

/** Roda `fn` numa transação com a equipe no contexto (a RLS do papel `app` vale). */
async function inTenant(c, tenantId, fn) {
  await c.query('BEGIN');
  try {
    await c.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
    const out = await fn();
    await c.query('COMMIT');
    return out;
  } catch (e) {
    await c.query('ROLLBACK').catch(() => undefined);
    throw e;
  }
}

/** Livro dos pedidos concluídos de todas as equipes ativas. Só ids e datas. */
export async function exportLedger(c) {
  const tenants = (await c.query('SELECT t AS id FROM gate_active_tenants() AS t')).rows.map((r) => r.id);
  const items = [];
  for (const tenantId of tenants) {
    const rows = await inTenant(c, tenantId, async () => (await c.query(
      `SELECT id, tenant_id, user_id, completed_at FROM deletion_requests WHERE status = 'done' ORDER BY completed_at, id`,
    )).rows);
    for (const r of rows) items.push({ id: r.id, tenant_id: r.tenant_id, user_id: r.user_id, completed_at: r.completed_at ? new Date(r.completed_at).toISOString() : null });
  }
  return items;
}

/** Lê e confere o livro: lista de objetos com exatamente as quatro chaves e ids UUID. Qualquer outro campo recusa o arquivo. */
export function parseLedger(text) {
  const data = JSON.parse(text);
  if (!Array.isArray(data)) throw new Error('livro inválido: esperado uma lista');
  for (const [i, it] of data.entries()) {
    const keys = it && typeof it === 'object' ? Object.keys(it).sort() : [];
    if (keys.join(',') !== [...LEDGER_KEYS].sort().join(',')) throw new Error(`livro inválido: item ${i} com campos diferentes de ${LEDGER_KEYS.join(', ')}`);
    for (const k of ['id', 'tenant_id', 'user_id']) if (!UUID.test(String(it[k]))) throw new Error(`livro inválido: item ${i}, ${k} não é UUID`);
    if (it.completed_at !== null && Number.isNaN(Date.parse(it.completed_at))) throw new Error(`livro inválido: item ${i}, completed_at não é data`);
  }
  return data;
}

/**
 * Situação de um item depois da restauração:
 *  - `clean`: o usuário não existe ou está `erased`;
 *  - `in_progress`: há outro pedido aberto (`queued` ou `running`) para o usuário;
 *  - `returned`: o usuário voltou e precisa ser apagado de novo.
 */
async function situation(c, it) {
  const u = (await c.query('SELECT status FROM users WHERE id = $1', [it.user_id])).rows[0];
  if (!u || u.status === 'erased') return 'clean'; // sem usuário, nenhuma tabela de aluno tem linha dele (chaves estrangeiras)
  const open = (await c.query(`SELECT id FROM deletion_requests WHERE user_id = $1 AND status IN ('queued','running') AND id <> $2`, [it.user_id, it.id])).rows;
  return open.length > 0 ? 'in_progress' : 'returned';
}

/**
 * Confere cada item do livro. Sem `confirm` só conta. Com `confirm`, para cada usuário que voltou, numa transação da equipe, faz o mesmo
 * que a rota 101 da HIST-ET-027 (`EraseService.request` e `beginErase`), sem pedir senha:
 * recoloca a linha do pedido com o mesmo id (`queued`, sem marca da passada anterior), passa o usuário a `erasing`
 * (o `markErased` do orquestrador só termina a partir de `erasing`), revoga as sessões dele com o motivo `account_erase`
 * e enfileira `privacy.erase` com o id do pedido como `objectId`. Se um passo falha, a transação desfaz tudo.
 * O orquestrador (`EraseOrchestrator`) é idempotente e apaga de novo.
 */
export async function applyLedger(c, ledger, { confirm = false, boss = null, requestId = `reapply-${randomUUID()}` } = {}) {
  const out = { ledger: ledger.length, reapplied: 0, alreadyClean: 0, inProgress: 0, dryRun: !confirm, returned: [] };
  for (const it of ledger) {
    const s = await inTenant(c, it.tenant_id, async () => {
      const st = await situation(c, it);
      if (st !== 'returned' || !confirm) return st;
      await c.query(
        `INSERT INTO deletion_requests (id, tenant_id, user_id, status) VALUES ($1, $2, $3, 'queued')
         ON CONFLICT (id) DO UPDATE SET status = 'queued', completed_at = NULL, health_purged_at = NULL, failure_code = NULL, updated_at = now()`,
        [it.id, it.tenant_id, it.user_id],
      );
      const u = await c.query(`UPDATE users SET status = 'erasing' WHERE id = $1 AND status IN ('active', 'disabled', 'erasing')`, [it.user_id]);
      if (u.rowCount !== 1) throw new Error('o usuário mudou durante a conferência');
      await c.query(`UPDATE sessions SET revoked_at = now(), revoked_reason = 'account_erase' WHERE user_id = $1 AND revoked_at IS NULL`, [it.user_id]);
      const id = await boss.send('privacy.erase', { tenantId: it.tenant_id, objectId: it.id, requestId: requestId.slice(0, 64) }, {
        db: { executeSql: async (text, values = []) => ({ rows: (await c.query(text, values)).rows }) },
      });
      if (id === null) throw new Error('a fila recusou o trabalho privacy.erase');
      return st;
    });
    if (s === 'clean') out.alreadyClean += 1;
    else if (s === 'in_progress') out.inProgress += 1;
    else {
      out.returned.push({ id: it.id, tenant_id: it.tenant_id, user_id: it.user_id });
      if (confirm) out.reapplied += 1;
    }
  }
  return out;
}

/** URL de conexão: REAPPLY_DATABASE_URL ou o padrão local de desenvolvimento. Nunca DATABASE_URL. */
export function databaseUrl(env = process.env, devDefault = () => buildUrls().DATABASE_URL) {
  return env.REAPPLY_DATABASE_URL || devDefault();
}

/** `host:porta/banco`, sem usuário nem senha. */
export function describeTarget(url) {
  const u = new URL(url);
  return `host ${u.hostname}:${u.port || '5432'}, banco ${decodeURIComponent(u.pathname.replace(/^\//, ''))}`;
}

async function main(argv) {
  const opt = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
  const exportTo = opt('--export-ledger');
  const ledgerFile = opt('--ledger');
  const confirm = argv.includes('--confirm');
  if (Boolean(exportTo) === Boolean(ledgerFile)) {
    console.error('uso: reapply-erasures.mjs --export-ledger <arquivo.json> | --ledger <arquivo.json> [--confirm]');
    return 2;
  }
  if (exportTo && confirm) {
    console.error('--export-ledger só lê: não aceita --confirm');
    return 2;
  }
  const url = databaseUrl();
  if (!url) {
    console.error('sem conexão: defina REAPPLY_DATABASE_URL (papel app). DATABASE_URL não é usada.');
    return 1;
  }
  let target;
  try {
    target = describeTarget(url);
  } catch {
    console.error('REAPPLY_DATABASE_URL não é uma URL válida');
    return 1;
  }
  const mode = exportTo ? 'exportar o livro (só lê)' : confirm ? 'reaplicar (--confirm, escreve)' : 'conferir (modo seco, não escreve)';
  console.log(`alvo: ${target}; modo: ${mode}`);
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  let boss = null;
  try {
    if (exportTo) {
      const items = await exportLedger(c);
      writeFileSync(exportTo, JSON.stringify(items, null, 2) + '\n', { mode: 0o600 });
      console.log(JSON.stringify({ exported: items.length, file: exportTo }));
      return 0;
    }
    const ledger = parseLedger(readFileSync(ledgerFile, 'utf8'));
    if (confirm) {
      boss = new PgBoss({ connectionString: url, schema: 'pgboss', migrate: false, createSchema: false, max: 1, supervise: false, schedule: false });
      boss.on('error', () => console.error('QUEUE errorCode=BOSS_ERROR'));
      await boss.start();
    }
    const out = await applyLedger(c, ledger, { confirm, boss });
    console.log(JSON.stringify(out));
    return 0;
  } catch (e) {
    console.error(`reapply-erasures falhou (${e.code ?? e.name}${e.message?.startsWith('livro inválido') ? `: ${e.message}` : ''})`);
    return 1;
  } finally {
    if (boss) await boss.stop({ graceful: false, wait: true }).catch(() => undefined);
    await c.end();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) process.exitCode = await main(process.argv.slice(2));
