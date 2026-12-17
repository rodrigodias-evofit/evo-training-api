// Núcleo testável da sonda de IA. Nenhum import de dist, rede ou chave.
export const HARD_MAX_CALLS = 20;
export const HARD_MAX_USD = 2;

/**
 * Faz as chamadas em ordem (modelo a modelo), checando os tetos ANTES de cada uma: o teto de chamadas e o de dólares
 * (gasto até aqui + estimativa da próxima). Os parâmetros só reduzem os tetos fixos, nunca os aumentam.
 * `callOnce({ model, index })` devolve `{ ok, approved, costUsd|null, latencyMs, failureCode? }`. Custo desconhecido conta a estimativa.
 */
export async function runProbe({ models, callsPerModel, maxCalls = HARD_MAX_CALLS, maxUsd = HARD_MAX_USD, estimateUsd = 0.15, callOnce, shouldStop = () => false }) {
  const cap = { calls: Math.min(maxCalls, HARD_MAX_CALLS), usd: Math.min(maxUsd, HARD_MAX_USD) };
  const out = { calls: 0, spentUsd: 0, stoppedBy: 'done', results: [] };
  for (const model of models) {
    for (let i = 0; i < callsPerModel; i++) {
      if (shouldStop()) { out.stoppedBy = 'interrupted'; return out; }
      if (out.calls >= cap.calls) { out.stoppedBy = 'max_calls'; return out; }
      if (out.spentUsd + estimateUsd > cap.usd) { out.stoppedBy = 'max_usd'; return out; }
      const r = await callOnce({ model, index: i });
      out.calls++;
      out.spentUsd += r.costUsd ?? estimateUsd;
      out.results.push({ model, ...r, costKnown: r.costUsd != null });
    }
  }
  return out;
}

const percentile = (sorted, p) => (sorted.length === 0 ? null : sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))]);

/** Por modelo: n, taxa de aprovação, p50 e p95 da latência, custo médio e custo total (custo desconhecido conta a estimativa). */
export function summarize(results, { estimateUsd = 0.15 } = {}) {
  const byModel = new Map();
  for (const r of results) (byModel.get(r.model) ?? byModel.set(r.model, []).get(r.model)).push(r);
  return [...byModel].map(([model, rs]) => {
    const lat = rs.map((r) => r.latencyMs).sort((a, b) => a - b);
    const total = rs.reduce((a, r) => a + (r.costUsd ?? estimateUsd), 0);
    return {
      model, n: rs.length, approvedRate: rs.filter((r) => r.approved).length / rs.length,
      p50: percentile(lat, 50), p95: percentile(lat, 95), avgUsd: total / rs.length, totalUsd: total,
    };
  });
}

/** Entre os modelos que cumprem os três limites, o de menor p95; empate: menor custo médio; nenhum cumpre: null. */
export function pickModel(summary, { minApproval = 0.8, maxP95Ms = 60000, maxAvgUsd = 0.15 } = {}) {
  const ok = summary.filter((s) => s.approvedRate >= minApproval && s.p95 !== null && s.p95 <= maxP95Ms && s.avgUsd <= maxAvgUsd);
  ok.sort((a, b) => a.p95 - b.p95 || a.avgUsd - b.avgUsd);
  return ok[0]?.model ?? null;
}

/** Fixture da sonda -> argumentos de buildWeekRequest (ids reais fictícios; a sonda monta os curtos). */
export function fixtureToInput(fx) {
  const marked = new Set(Object.keys(fx.marks));
  return {
    level: fx.level, daysPerWeek: fx.daysPerWeek, minutesPerSession: fx.minutesPerSession, equipment: [...fx.equipment],
    intent: fx.intent, phase: fx.phase, oneRmFor: [...marked], baseWeek: fx.baseWeek,
    allowed: fx.exercises.map((e) => ({ id: e.id, name: e.name, pattern: e.pattern, kind: e.kind, equipment: [...e.equipment] })),
  };
}

/** Rascunho com ids reais -> árvore do motor (src/method). `catalog` é a lista `exercises` da fixture. */
export function draftToTree(draft, catalog) {
  const byId = new Map(catalog.map((e) => [e.id, e]));
  let seq = 0;
  return {
    days: draft.days.map((day) => ({
      dayIndex: day.dayIndex,
      items: day.blocks.flatMap((b) =>
        b.items.map((it, position) => {
          const e = byId.get(it.exercise);
          if (!e) throw new Error('exercício fora da fixture');
          seq += 1;
          return {
            id: `i${seq}`,
            exercise: {
              code: e.id, namePt: e.name, pattern: e.pattern, kind: e.kind, isTechnique: false, highImpact: false, stressRegions: e.stressRegions,
              equipment: e.equipment, substitutes: {}, visible: true,
            },
            blockKind: b.kind, part: b.part, position, sets: it.sets, reps: it.reps, durationSec: it.durationSec, distanceM: it.distanceM, calories: it.calories,
            load: { kind: it.load.kind, value: it.load.value }, format: b.format,
            formatParams: Object.fromEntries(Object.entries(b.formatParams).filter(([, v]) => v !== null)),
            groupMode: 'solo', videoQuery: `${e.name.toLowerCase()} execucao`, changeState: null,
          };
        }),
      ),
    })),
  };
}

export function formatTable(summary) {
  const pad = (s, n) => String(s).padEnd(n);
  const rows = summary.map((s) => `${pad(s.model, 42)} ${pad(s.n, 3)} ${pad(`${Math.round(s.approvedRate * 100)}%`, 5)} ${pad(s.p50, 7)} ${pad(s.p95, 7)} ${pad(s.avgUsd.toFixed(4), 8)} ${s.totalUsd.toFixed(4)}`);
  return [`${pad('modelo', 42)} ${pad('n', 3)} ${pad('aprov', 5)} ${pad('p50ms', 7)} ${pad('p95ms', 7)} ${pad('médio$', 8)} total$`, ...rows].join('\n');
}
