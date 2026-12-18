import { Injectable } from '@nestjs/common';
import { parseToken } from '../crypto/token.js';
import { Db } from '../db/db.js';
import { accessIp } from './client-ip.js';

export interface SessionRow {
  session_id: string;
  tenant_id: string;
  user_id: string;
  client: string;
  revoked_at: Date | null;
  is_admin: boolean;
  is_coach: boolean;
  is_athlete: boolean;
}

type HeaderReq = { headers: Record<string, string | string[] | undefined>; ip?: string };

/** O token de `Authorization: Bearer <token>`. Sem o cabeçalho, com outro esquema ou vazio: null. */
export const bearerOf = (req: HeaderReq): string | null => {
  const h = req.headers.authorization;
  if (typeof h !== 'string' || !h.startsWith('Bearer ')) return null;
  const t = h.slice(7).trim();
  return t.length > 0 ? t : null;
};

/**
 * Busca da sessão do pedido, feita uma vez por pedido. O limitador (http.module.ts) e a guarda (auth.guard.ts) dividem o resultado:
 * o limitador roda primeiro e precisa saber se o token vale; a guarda reaproveita a mesma consulta.
 */
@Injectable()
export class SessionLookup {
  private readonly memo = new WeakMap<object, Promise<SessionRow | undefined>>();

  constructor(private readonly db: Db) {}

  /** Sessão do token (aberta ou revogada), ou `undefined` quando o token não existe, venceu ou está fora do formato. */
  find(req: HeaderReq): Promise<SessionRow | undefined> {
    let p = this.memo.get(req);
    if (!p) {
      p = this.query(req);
      this.memo.set(req, p);
    }
    return p;
  }

  /** O token é de uma sessão aberta? Erro de banco conta como não: o pedido cai no limite sem token. */
  async isValid(req: HeaderReq): Promise<boolean> {
    try {
      const row = await this.find(req);
      return row !== undefined && row.revoked_at === null;
    } catch {
      return false;
    }
  }

  /**
   * Uso da API autenticada (retenção, conta parada): a cada 5 minutos de uso, no máximo, a sessão leva `last_used_at`, o usuário leva
   * `last_active_at` e o registro de acesso ganha uma linha com o IP (Marco Civil, art. 15). Tudo na mesma transação da busca.
   */
  private async query(req: HeaderReq): Promise<SessionRow | undefined> {
    const raw = bearerOf(req);
    const parsed = raw ? parseToken(raw) : null;
    if (!parsed) return undefined;
    // Uma consulta, sem cache entre pedidos: a revogação vale já na requisição seguinte.
    return this.db.asTenant(parsed.tenantId, () =>
      this.db.transaction(async () => {
        const rows = await this.db.client().$queryRaw<SessionRow[]>`
          SELECT s.id AS session_id, s.tenant_id, s.user_id, s.client, s.revoked_at, u.is_admin, u.is_coach, u.is_athlete
          FROM sessions s JOIN users u ON u.tenant_id = s.tenant_id AND u.id = s.user_id
          WHERE s.tenant_id = ${parsed.tenantId}::uuid AND s.token_hash = ${parsed.hash} AND s.expires_at > now()
            AND s.last_used_at > now() - interval '30 days' AND u.status = 'active'`;
        const found = rows[0];
        if (found && !found.revoked_at) {
          const touched = await this.db.client().$executeRaw`
            UPDATE sessions SET last_used_at = now()
            WHERE id = ${found.session_id}::uuid AND last_used_at < now() - interval '5 minutes'`;
          if (touched === 1) {
            await this.db.client().$executeRaw`UPDATE users SET last_active_at = now() WHERE id = ${found.user_id}::uuid`;
            const ip = accessIp(req);
            if (ip) {
              await this.db.client().$executeRaw`
                INSERT INTO access_ip_log (tenant_id, user_id, ip) VALUES (${found.tenant_id}::uuid, ${found.user_id}::uuid, ${ip}::inet)`;
            }
          }
        }
        return found;
      }),
    );
  }
}
