import { AsyncLocalStorage } from 'node:async_hooks';

export interface Actor {
  userId: string;
  sessionId: string;
  roles: { admin: boolean; coach: boolean; athlete: boolean };
}
export interface RequestContext {
  requestId: string;
  tenantId?: string;
  actor?: Actor;
  tx?: unknown; // só platform/db conhece o tipo
  inTx: boolean;
  http?: { method: string; route: string }; // método e padrão da rota (nunca a URL), para o authz.denied do AccessGate
  /** Chave de idempotência do pedido em curso (só platform/idempotency lê e escreve). `settled`: a resposta já foi gravada na transação do efeito. */
  idempotency?: { key: string; userId: string; status: number; settled: boolean };
}
export const als = new AsyncLocalStorage<RequestContext>();
export const currentContext = (): RequestContext | undefined => als.getStore();
