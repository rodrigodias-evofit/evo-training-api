import { Injectable } from '@nestjs/common';
import { Db } from './db.js';
import { PrismaService } from './prisma.service.js';

export interface GateUser {
  user_id: string;
  tenant_id: string;
  password_hash: string | null;
  status: string;
}

/** Única via das funções de porta e do `login_throttle`. Nada aqui abre transação nem usa o contexto de equipe. */
@Injectable()
export class GateService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly db: Db,
  ) {}

  async userByEmail(email: string): Promise<GateUser | null> {
    const rows = await this.prisma.raw.$queryRaw<GateUser[]>`SELECT * FROM gate_user_by_email(${email})`;
    return rows[0] ?? null;
  }

  async activeTenants(): Promise<string[]> {
    const rows = await this.prisma.raw.$queryRaw<{ gate_active_tenants: string }[]>`SELECT gate_active_tenants()`;
    return rows.map((r) => r.gate_active_tenants);
  }

  /** Todas as equipes, com a marca `active` (a desativada vem com `false`). Só a varredura usa (migração 028). */
  async sweepTenants(): Promise<Array<{ id: string; active: boolean }>> {
    return this.prisma.raw.$queryRaw<{ id: string; active: boolean }[]>`SELECT id, active FROM gate_sweep_tenants()`;
  }

  /**
   * Retenção (migração 030): apaga até `limit` linhas de auditoria do operador (`tenant_id` nulo) mais antigas que `before`.
   * A função corta no mais antigo entre `before` e 6 meses. Só o trabalho diário `ops.retention` usa.
   */
  async retentionAuditOperator(before: Date, limit: number): Promise<number> {
    const r = await this.prisma.raw.$queryRaw<{ n: number }[]>`SELECT gate_retention_audit_operator(${before}::timestamptz, ${limit}::int) AS n`;
    return r[0]!.n;
  }

  /**
   * Trava de sessão do PostgreSQL com o nome dado, numa conexão própria fora do pool: vale entre processos e instâncias do mesmo banco.
   * Devolve `null` se outra conexão já tem a trava. `release` solta a trava e fecha a conexão; se o processo cair, a trava some com a conexão.
   */
  async trySessionLock(name: string): Promise<{ release(): Promise<void> } | null> {
    const c = await this.prisma.openSession();
    try {
      const r = await c.query<{ ok: boolean }>('SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS ok', [name]);
      if (!r.rows[0]?.ok) {
        await c.end();
        return null;
      }
    } catch (e) {
      await c.end().catch(() => undefined);
      throw e;
    }
    return {
      release: async () => {
        await c.query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', [name]).catch(() => undefined);
        await c.end().catch(() => undefined);
      },
    };
  }

  /** Abre o contexto de uma equipe achada pela porta (o código de identidade não chama `asTenant` direto: BR-7). */
  inTenant<T>(tenantId: string, fn: () => Promise<T>): Promise<T> {
    return this.db.asTenant(tenantId, fn);
  }

  /**
   * Devolve segundos restantes de bloqueio, ou 0. `at` é o instante de referência (o relógio do módulo, nos testes);
   * sem ele, vale o relógio do banco.
   */
  async throttleRemainingSec(emailHmac: Buffer, at?: Date): Promise<number> {
    const t = at ?? null;
    const r = await this.prisma.raw.$queryRaw<{ s: number }[]>`
      SELECT COALESCE(CEIL(EXTRACT(EPOCH FROM (locked_until - COALESCE(${t}::timestamptz, now()))))::int, 0) AS s
      FROM login_throttle WHERE email_hmac = ${emailHmac} AND locked_until > COALESCE(${t}::timestamptz, now())`;
    return r[0]?.s ?? 0;
  }

  /**
   * Conta uma falha em uma instrução só (atômica: tentativas concorrentes não perdem contagem).
   * A contagem recomeça em 1 quando o bloqueio venceu ou a última falha tem mais de 15 minutos (L-82).
   * `limit` = falhas que travam: 5 para a chave do e-mail, 50 para a chave do IP, 5 para a senha das rotas de privacidade.
   */
  async throttleFail(keyHmac: Buffer, limit: number, at?: Date): Promise<{ failures: number; lockedSec: number }> {
    const t = at ?? null;
    const r = await this.prisma.raw.$queryRaw<{ failures: number; locked_sec: number }[]>`
      INSERT INTO login_throttle (email_hmac, failures, locked_until, updated_at)
      VALUES (${keyHmac}, 1, NULL, COALESCE(${t}::timestamptz, now()))
      ON CONFLICT (email_hmac) DO UPDATE SET
        failures = CASE WHEN (login_throttle.locked_until IS NOT NULL AND login_throttle.locked_until <= COALESCE(${t}::timestamptz, now()))
                          OR login_throttle.updated_at < COALESCE(${t}::timestamptz, now()) - interval '15 minutes'
                        THEN 1 ELSE login_throttle.failures + 1 END,
        locked_until = CASE WHEN (CASE WHEN (login_throttle.locked_until IS NOT NULL AND login_throttle.locked_until <= COALESCE(${t}::timestamptz, now()))
                          OR login_throttle.updated_at < COALESCE(${t}::timestamptz, now()) - interval '15 minutes'
                                       THEN 1 ELSE login_throttle.failures + 1 END) >= ${limit}
                            THEN COALESCE(${t}::timestamptz, now()) + interval '15 minutes' ELSE NULL END,
        updated_at = COALESCE(${t}::timestamptz, now())
      RETURNING failures::int AS failures,
        COALESCE(CEIL(EXTRACT(EPOCH FROM (locked_until - COALESCE(${t}::timestamptz, now()))))::int, 0) AS locked_sec`;
    const row = r[0]!;
    return { failures: row.failures, lockedSec: row.locked_sec };
  }

  /** O papel app não tem DELETE em login_throttle. */
  async throttleReset(emailHmac: Buffer, at?: Date): Promise<void> {
    const t = at ?? null;
    await this.prisma.raw.$executeRaw`
      UPDATE login_throttle SET failures = 0, locked_until = NULL, updated_at = COALESCE(${t}::timestamptz, now()) WHERE email_hmac = ${emailHmac}`;
  }
}
