#!/usr/bin/env node
// Sonda manual: mede modelo, latência e custo com o aluno fictício de scripts/fixtures/ai-probe.json. NÃO roda na porta de saída.
// Exige `heavy yarn build` antes (importa de ../dist). Lê OPENROUTER_API_KEY só de process.env: nunca de arquivo, nunca imprime.
// Uso: node scripts/ai-probe.mjs --models a,b,c --calls-per-model 5 [--max-calls 20] [--max-usd 2] [--dry-run] [--fake-cost-usd 0.05]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { HARD_MAX_CALLS, HARD_MAX_USD, draftToTree, fixtureToInput, formatTable, pickModel, runProbe, summarize } from './lib/probe-core.mjs';

const root = new URL('..', import.meta.url);
const { values: o } = parseArgs({
  options: {
    models: { type: 'string' }, 'calls-per-model': { type: 'string', default: '5' }, 'max-calls': { type: 'string' }, 'max-usd': { type: 'string' },
    'dry-run': { type: 'boolean', default: false }, 'fake-cost-usd': { type: 'string', default: '0.05' },
  },
  strict: true,
});
const models = (o.models ?? '').split(',').map((s) => s.trim()).filter(Boolean);
if (models.length === 0) { console.error('Uso: node scripts/ai-probe.mjs --models a,b,c [--calls-per-model 5] [--max-calls N] [--max-usd N] [--dry-run]'); process.exit(2); }
const num = (v, d) => { const n = v === undefined ? d : Number(v); if (!Number.isFinite(n) || n < 0) { console.error('Valor numérico inválido.'); process.exit(2); } return n; };
const callsPerModel = Math.max(1, Math.floor(num(o['calls-per-model'], 5)));
const maxCalls = Math.min(num(o['max-calls'], HARD_MAX_CALLS), HARD_MAX_CALLS);
const maxUsd = Math.min(num(o['max-usd'], HARD_MAX_USD), HARD_MAX_USD);

const apiKey = process.env.OPENROUTER_API_KEY;
if (!o['dry-run'] && !apiKey) { console.error('Defina OPENROUTER_API_KEY no ambiente (a chave não é lida de arquivo). Para testar sem chave, use --dry-run.'); process.exit(2); }

const dist = (p) => import(new URL(`dist/${p}`, root).href);
const [{ OpenRouterGateway }, { FakeAiGateway }, { buildWeekRequest, baseItemsOf }, { acceptWeekDraft }, { validateWeek }] = await Promise.all([
  dist('modules/ai/infra/openrouter.gateway.js'), dist('modules/ai/infra/fake-ai.gateway.js'), dist('modules/ai/app/week-request.js'),
  dist('modules/ai/app/accept-week-draft.js'), dist('method/index.js'),
]);

const fx = JSON.parse(readFileSync(new URL('scripts/fixtures/ai-probe.json', root), 'utf8'));
const { request, aliases } = buildWeekRequest(fixtureToInput(fx)); // ids curtos e1..e40
const base = baseItemsOf(request);
const athlete = {
  intent: fx.intent, previousPhase: 'base', previousTree: null, injuries: [], equipment: fx.equipment, marks: fx.marks,
};
const validate = (draft) => validateWeek(draftToTree(draft, fx.exercises), athlete).errors.map((v) => v.rule);

const gatewayFor = (model) =>
  o['dry-run']
    ? new FakeAiGateway({ costMicro: BigInt(Math.round(Number(o['fake-cost-usd']) * 1e6)), model })
    : new OpenRouterGateway(
        { nodeEnv: 'development', baseUrl: (process.env.AI_BASE_URL || 'https://openrouter.ai/api/v1').replace(/\/+$/, ''), modelWeek: model,
          priceInMicroPerMtok: Number(process.env.AI_PRICE_IN_MICRO_PER_MTOK || 0), priceOutMicroPerMtok: Number(process.env.AI_PRICE_OUT_MICRO_PER_MTOK || 0) },
        apiKey,
      );

// Uma chamada, sem nova tentativa: mede a primeira resposta.
async function callOnce({ model }) {
  const started = performance.now();
  let r;
  try {
    r = await gatewayFor(model).generateWeek(request, { requestId: 'sonda', tenantId: 'sonda', timeoutMs: 90000, attempt: 1, forbidden: [] });
  } catch {
    return { ok: false, approved: false, costUsd: null, latencyMs: Math.round(performance.now() - started), failureCode: 'EXCEPTION' }; // nunca a mensagem de origem
  }
  const latencyMs = Math.round(r.usage?.latencyMs ?? performance.now() - started);
  const costUsd = r.usage && r.usage.costMicro !== null && !r.usage.costEstimated ? Number(r.usage.costMicro) / 1e6 : null;
  if (!r.ok) return { ok: false, approved: false, costUsd, latencyMs, failureCode: r.failure.code };
  const accepted = acceptWeekDraft(r.data, { aliases, base, validate }); // aceite do pedido + regras duras do método
  return { ok: true, approved: accepted.ok, costUsd, latencyMs, ...(accepted.ok ? {} : { failureCode: 'REJECTED', reasons: accepted.reasons.slice(0, 5) }) };
}

let interrupted = false;
process.on('SIGINT', () => { interrupted = true; console.error('\nInterrompido: o resumo parcial sai ao fim da chamada em curso.'); });

const out = await runProbe({ models, callsPerModel, maxCalls, maxUsd, callOnce, shouldStop: () => interrupted });
const summary = summarize(out.results);
console.log(formatTable(summary));
console.log(`\nchamadas: ${out.calls} · gasto estimado: US$ ${out.spentUsd.toFixed(4)} · parou por: ${out.stoppedBy}`);
const pick = pickModel(summary);
console.log(pick ? `modelo elegível de menor p95: ${pick}` : 'nenhum modelo elegível (aprovação >= 80%, p95 <= 60 s, custo médio <= US$ 0,15)');

mkdirSync(new URL('scripts/out/', root), { recursive: true });
const file = new URL(`scripts/out/ai-probe-${new Date().toISOString().slice(0, 10)}.json`, root);
// Sem chave e sem corpo de resposta: só números e códigos.
writeFileSync(file, `${JSON.stringify({ dryRun: o['dry-run'], ...out, summary, pick }, null, 2)}\n`);
console.log(`relatório: ${file.pathname}`);
