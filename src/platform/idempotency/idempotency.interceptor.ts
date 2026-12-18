import { CallHandler, ExecutionContext, Injectable, NestInterceptor, UseInterceptors, applyDecorators } from '@nestjs/common';
import { HTTP_CODE_METADATA } from '@nestjs/common/constants.js';
import type { Request } from 'express';
import { defer, from, lastValueFrom, Observable } from 'rxjs';
import { z } from 'zod';
import { sha256 } from '../crypto/hash.js';
import { Db } from '../db/db.js';
import { AppError } from '../errors/app-error.js';
import { als, currentContext, type RequestContext } from '../tenancy/context.js';
import { canonicalJson } from './canonical-json.js';

interface KeyRow {
  request_hash: Buffer;
  state: 'running' | 'done';
  response_status: number | null;
  response_body: unknown;
}
const uuidSchema = z.uuid();

type Scope = NonNullable<RequestContext['idempotency']>;

/**
 * Grava a resposta da chave de idempotência do pedido em curso NA transação aberta, a mesma do efeito (`done` com o corpo).
 * Se o processo cair depois do efeito e antes de o interceptor gravar `done`, a chave já está `done`: a repetição devolve a resposta guardada
 * e o efeito não roda de novo. Sem chave no contexto (rota sem @Idempotent ou sem o cabeçalho opcional), não faz nada.
 * Chame por último, com o corpo exato que a rota devolve. Só grava se a chave ainda está `running` (outra execução pode ter gravado antes).
 */
export async function settleIdempotentResponse(db: Db, body: unknown): Promise<void> {
  const s = currentContext()?.idempotency;
  if (!s) return;
  const json = JSON.stringify(body === undefined ? null : body);
  const n = await db.client().$executeRaw`
    UPDATE idempotency_keys SET state = 'done', response_status = ${s.status}::smallint, response_body = ${json}::jsonb
    WHERE tenant_id = app_tenant_id() AND user_id = ${s.userId}::uuid AND key = ${s.key} AND state = 'running'`;
  if (n === 1) s.settled = true;
}

/**
 * Idempotência por (equipe, usuário, chave) por 24 horas. Roda depois do guard, com o ator no contexto.
 * Só guarda o que a rota devolve: respostas nunca levam token, então o registro também não leva.
 * Uma chave `running` há mais de 60 s pode ser retomada (o processo pode ter caído). Por isso o `done` só é gravado com a chave ainda
 * `running`: entre duas execuções da mesma chave, só a primeira que termina grava, e a outra devolve a resposta guardada.
 * Rotas cujo efeito não pode repetir gravam a resposta na transação do efeito com `settleIdempotentResponse`.
 */
@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(private readonly db: Db) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = ctx.switchToHttp().getRequest<Request>();
    const handler = ctx.getHandler();
    const raw = req.headers['idempotency-key'];
    const key = typeof raw === 'string' ? raw : '';
    const actor = currentContext()?.actor;
    const tenantId = currentContext()?.tenantId;
    if (!actor || !tenantId) throw new AppError('AUTH_REQUIRED', 401); // @Idempotent() só vale em rota autenticada
    if (!uuidSchema.safeParse(key).success) throw new AppError('VALIDATION_FAILED', 422);
    const status: number =
      (Reflect.getMetadata(HTTP_CODE_METADATA, handler) as number | undefined) ?? (req.method === 'POST' ? 201 : 200);
    const requestHash = sha256(`${req.method} ${req.baseUrl}${req.path} ${canonicalJson(req.body)}`);
    const userId = actor.userId;

    return defer(() => from(this.run(key, userId, requestHash, status, () => lastValueFrom(next.handle()))));
  }

  /** Roda o caso de uso com a chave no contexto, para `settleIdempotentResponse`. */
  private execWithScope(scope: Scope, exec: () => Promise<unknown>): Promise<unknown> {
    const ctx = als.getStore();
    return ctx ? als.run({ ...ctx, idempotency: scope }, exec) : exec();
  }

  /**
   * `done` com o corpo, só se a chave ainda está `running`. Se outra execução da mesma chave já gravou, devolve a resposta dela:
   * as duas respostas ficam iguais. Se a transação do efeito já gravou (`settled`), devolve o resultado desta execução.
   */
  private async complete(key: string, userId: string, status: number, scope: Scope, result: unknown): Promise<unknown> {
    if (scope.settled) return result;
    const body = JSON.stringify(result === undefined ? null : result);
    return this.db.transaction(async () => {
      const done = await this.db.client().$queryRaw<{ one: number }[]>`
        UPDATE idempotency_keys SET state = 'done', response_status = ${status}::smallint, response_body = ${body}::jsonb
        WHERE tenant_id = app_tenant_id() AND user_id = ${userId}::uuid AND key = ${key} AND state = 'running'
        RETURNING 1 AS one`;
      if (done.length) return result;
      const rows = await this.db.client().$queryRaw<{ state: string; response_body: unknown }[]>`
        SELECT state, response_body FROM idempotency_keys WHERE tenant_id = app_tenant_id() AND user_id = ${userId}::uuid AND key = ${key}`;
      return rows[0]?.state === 'done' ? rows[0].response_body : result;
    });
  }

  private async run(key: string, userId: string, requestHash: Buffer, status: number, exec: () => Promise<unknown>): Promise<unknown> {
    // Reivindicação em transação curta, confirmada antes de executar o caso de uso.
    const existing = await this.db.transaction(async () => {
      const claimed = await this.db.client().$queryRaw<{ one: number }[]>`
        INSERT INTO idempotency_keys (tenant_id, user_id, key, request_hash, state, expires_at)
        VALUES (app_tenant_id(), ${userId}::uuid, ${key}, ${requestHash}, 'running', now() + interval '24 hours')
        ON CONFLICT (tenant_id, user_id, key) DO UPDATE
          SET created_at = now(), expires_at = now() + interval '24 hours'
          WHERE idempotency_keys.state = 'running' AND idempotency_keys.created_at < now() - interval '60 seconds'
            AND idempotency_keys.request_hash = EXCLUDED.request_hash
        RETURNING 1 AS one`;
      if (claimed.length) return null;
      const rows = await this.db.client().$queryRaw<KeyRow[]>`
        SELECT request_hash, state, response_status, response_body FROM idempotency_keys
        WHERE tenant_id = app_tenant_id() AND user_id = ${userId}::uuid AND key = ${key}`;
      return rows[0] ?? ({ state: 'running', request_hash: requestHash, response_status: null, response_body: null } as KeyRow);
    });

    if (existing) {
      if (!Buffer.from(existing.request_hash).equals(requestHash)) throw new AppError('IDEMPOTENCY_KEY_REUSED', 422);
      if (existing.state === 'done') return existing.response_body;
      throw new AppError('IDEMPOTENCY_IN_PROGRESS', 409);
    }

    const scope: Scope = { key, userId, status, settled: false };
    let result: unknown;
    try {
      result = await this.execWithScope(scope, exec);
    } catch (e) {
      // Erro: libera a chave para outra tentativa e relança o mesmo erro.
      await this.db.transaction(
        () => this.db.client().$executeRaw`
          DELETE FROM idempotency_keys
          WHERE tenant_id = app_tenant_id() AND user_id = ${userId}::uuid AND key = ${key} AND state = 'running'`,
      );
      throw e;
    }
    return this.complete(key, userId, status, scope, result);
  }
}

/** Aplica o interceptor. A rota precisa ser autenticada e o cabeçalho `Idempotency-Key` (UUID) é obrigatório. */
export const Idempotent = () => applyDecorators(UseInterceptors(IdempotencyInterceptor));
