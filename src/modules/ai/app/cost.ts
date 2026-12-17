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

/**
 * Custo que o acerto grava e soma em `spent`. Informado: o valor. Pedido que saiu com custo desconhecido (`costMicro` nulo e estimado):
 * cobra a reserva, que o banco lê da própria linha. Pedido que nunca saiu: 0.
 */
export function settleCostOf(usage: Usage | undefined): { costMicro: bigint | null; chargeReserve: boolean; estimated: boolean } {
  if (!usage) return { costMicro: 0n, chargeReserve: false, estimated: false };
  if (usage.costMicro !== null) return { costMicro: usage.costMicro, chargeReserve: false, estimated: usage.costEstimated };
  return usage.costEstimated ? { costMicro: null, chargeReserve: true, estimated: true } : { costMicro: 0n, chargeReserve: false, estimated: false };
}

/** Soma o uso das chamadas de um pedido. Uma chamada de custo desconhecido torna o total desconhecido (o acerto cobra a reserva: nunca subestima). */
export function sumUsage(parts: Usage[], fallback: { provider: string; model: string }): Usage {
  const last = parts[parts.length - 1];
  const known = <T>(f: (u: Usage) => T | null): T | null => {
    const vs = parts.map(f).filter((v): v is T => v !== null);
    return vs.length ? vs.reduce((a, b) => ((a as number) + (b as number)) as T) : null;
  };
  const unknownCost = parts.some((u) => u.costMicro === null && u.costEstimated);
  const costs = parts.map((u) => u.costMicro).filter((v): v is bigint => v !== null);
  return {
    provider: last?.provider ?? fallback.provider,
    model: last?.model ?? fallback.model,
    tokensIn: known((u) => u.tokensIn),
    tokensOut: known((u) => u.tokensOut),
    costMicro: unknownCost ? null : costs.reduce((a, b) => a + b, 0n),
    costEstimated: unknownCost || parts.some((u) => u.costEstimated),
    latencyMs: parts.reduce((a, u) => a + u.latencyMs, 0),
    attempts: parts.reduce((a, u) => a + u.attempts, 0),
  };
}
