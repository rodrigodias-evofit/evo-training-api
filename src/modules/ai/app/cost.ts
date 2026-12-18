import type { Usage } from '../infra/ai-gateway.js';

/** `usage.cost` do fornecedor, em dólar, vira milionésimos de dólar. Valor ausente, negativo ou não finito: desconhecido. */
export function costFromDollars(cost: unknown): bigint | null {
  if (typeof cost !== 'number' || !Number.isFinite(cost) || cost < 0 || cost > 1e6) return null;
  return BigInt(Math.round(cost * 1e6));
}

/** Estimativa por tokens e preço por milhão de tokens. Preço 0 nos dois lados = preço desconhecido (null). */
export function estimateByTokens(tokensIn: number | null, tokensOut: number | null, priceInMicroPerMtok: number, priceOutMicroPerMtok: number): bigint | null {
  if (tokensIn === null && tokensOut === null) return null;
  if (priceInMicroPerMtok <= 0 && priceOutMicroPerMtok <= 0) return null;
  const micro = (BigInt(tokensIn ?? 0) * BigInt(priceInMicroPerMtok) + BigInt(tokensOut ?? 0) * BigInt(priceOutMicroPerMtok) + 999_999n) / 1_000_000n; // arredonda para cima
  return micro;
}

/** Chamadas de custo desconhecido dentro do uso: a soma guarda a contagem; uma chamada só conta 1 se saiu sem custo (`costMicro` nulo e estimado). */
export function unknownCostCalls(u: Usage): number {
  if (u.unknownCostCalls !== undefined) return u.unknownCostCalls;
  return u.costMicro === null && u.costEstimated ? 1 : 0;
}

/**
 * Custo que o acerto grava e soma em `spent`: `costMicro` + `reserveCharges` × a reserva da linha (o banco lê a reserva da própria linha).
 * Informado: o valor. Cada chamada que saiu com custo desconhecido cobra uma reserva inteira (L-102), somada ao custo informado das outras.
 * Pedido que nunca saiu: 0.
 */
export function settleCostOf(usage: Usage | undefined): { costMicro: bigint; reserveCharges: number; estimated: boolean } {
  if (!usage) return { costMicro: 0n, reserveCharges: 0, estimated: false };
  const n = unknownCostCalls(usage);
  if (n === 0) return { costMicro: usage.costMicro ?? 0n, reserveCharges: 0, estimated: usage.costEstimated };
  return { costMicro: usage.knownCostMicro ?? 0n, reserveCharges: n, estimated: true };
}

/**
 * Soma o uso das chamadas de um pedido. Uma chamada de custo desconhecido torna o total desconhecido (`costMicro` nulo); a soma guarda
 * quantas chamadas foram assim e o custo informado das demais, para o acerto cobrar uma reserva por chamada (nunca subestima).
 */
export function sumUsage(parts: Usage[], fallback: { provider: string; model: string }): Usage {
  const last = parts[parts.length - 1];
  const known = <T>(f: (u: Usage) => T | null): T | null => {
    const vs = parts.map(f).filter((v): v is T => v !== null);
    return vs.length ? vs.reduce((a, b) => ((a as number) + (b as number)) as T) : null;
  };
  const unknown = parts.reduce((a, u) => a + unknownCostCalls(u), 0);
  const knownMicro = parts.reduce((a, u) => a + (unknownCostCalls(u) > 0 ? (u.knownCostMicro ?? 0n) : (u.costMicro ?? 0n)), 0n);
  return {
    provider: last?.provider ?? fallback.provider,
    model: last?.model ?? fallback.model,
    tokensIn: known((u) => u.tokensIn),
    tokensOut: known((u) => u.tokensOut),
    costMicro: unknown > 0 ? null : knownMicro,
    costEstimated: unknown > 0 || parts.some((u) => u.costEstimated),
    latencyMs: parts.reduce((a, u) => a + u.latencyMs, 0),
    attempts: parts.reduce((a, u) => a + u.attempts, 0),
    ...(unknown > 0 ? { unknownCostCalls: unknown, knownCostMicro: knownMicro } : {}),
  };
}

/** Uso de uma chamada cujo envio não se pode confirmar (exceção do gateway que não é PiiLeakError): custo desconhecido, cobra uma reserva. */
export function unknownCostUsage(m: { provider: string; model: string }): Usage {
  return { provider: m.provider, model: m.model, tokensIn: null, tokensOut: null, costMicro: null, costEstimated: true, latencyMs: 0, attempts: 1 };
}
