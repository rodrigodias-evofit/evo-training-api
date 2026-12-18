import { Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';

/** Conta que pode receber o aviso ou ser apagada por estar parada. `email` só serve para o envio do aviso; nunca vai a registro. */
export interface IdleAccount {
  id: string;
  email: string;
  is_admin: boolean;
}

/** Estado das contas que a retenção trata: só `active` e `disabled` (as outras já estão em apagamento ou apagadas). */
const OPEN = ['active', 'disabled'];

/**
 * Consultas da retenção (trabalho diário `ops.retention`). Tudo roda na transação atual, com a equipe do contexto (RLS).
 * As funções `gate_retention_*` (migração 030) apagam no lugar do evo_migrator e cortam no mais antigo dos dois prazos: o pedido e o mínimo legal.
 * "Atividade" é `users.last_active_at`: login (rota de login) ou uso da API autenticada (SessionLookup, no máximo a cada 5 minutos).
 */
@Injectable()
export class RetentionRepository {
  constructor(private readonly db: Db) {}

  /** Registro de acesso (IP) mais antigo que `before`. Devolve quantas linhas saíram (no máximo `limit`). */
  async purgeAccess(before: Date, limit: number): Promise<number> {
    const r = await this.db.client().$queryRaw<{ n: number }[]>`SELECT gate_retention_access(${before}::timestamptz, ${limit}::int) AS n`;
    return r[0]!.n;
  }

  /** Auditoria da equipe mais antiga que `before`. */
  async purgeAudit(before: Date, limit: number): Promise<number> {
    const r = await this.db.client().$queryRaw<{ n: number }[]>`SELECT gate_retention_audit(${before}::timestamptz, ${limit}::int) AS n`;
    return r[0]!.n;
  }

  /** Prova de aceite de conta apagada antes de `before`: aceites, pedido de apagamento e o marcador (se nada mais o cita). */
  async purgeProofs(before: Date, limit: number): Promise<{ accounts: number; markers: number; consents: number; terms: number }> {
    const r = await this.db.client().$queryRaw<{ accounts: number; markers: number; consents: number; terms: number }[]>`
      SELECT accounts, markers, consents, terms FROM gate_retention_proofs(${before}::timestamptz, ${limit}::int)`;
    return r[0]!;
  }

  /** Atividade depois do aviso: o aviso perde o efeito (o apagamento não acontece) e um novo período de 12 meses começa. */
  async cancelNotices(): Promise<number> {
    return this.db.client().$executeRaw`
      UPDATE users SET inactivity_notice_at = NULL
      WHERE status = ANY(${OPEN}::text[]) AND inactivity_notice_at IS NOT NULL AND last_active_at > inactivity_notice_at`;
  }

  /** Contas sem atividade desde `idleBefore` e ainda sem aviso. */
  async toNotify(idleBefore: Date, limit: number): Promise<IdleAccount[]> {
    return this.db.client().$queryRaw<IdleAccount[]>`
      SELECT id, email, is_admin FROM users
      WHERE status = ANY(${OPEN}::text[]) AND inactivity_notice_at IS NULL AND COALESCE(last_active_at, created_at) < ${idleBefore}::timestamptz
      ORDER BY id LIMIT ${limit}::int`;
  }

  /** Grava a data do aviso, só se a conta continua parada e sem aviso (outra execução não grava duas vezes). */
  async markNotified(userId: string, idleBefore: Date, at: Date): Promise<boolean> {
    const n = await this.db.client().$executeRaw`
      UPDATE users SET inactivity_notice_at = ${at}::timestamptz
      WHERE id = ${userId}::uuid AND status = ANY(${OPEN}::text[]) AND inactivity_notice_at IS NULL
        AND COALESCE(last_active_at, created_at) < ${idleBefore}::timestamptz`;
    return n === 1;
  }

  /** Contas avisadas antes de `noticeBefore` e sem atividade desde o aviso. */
  async toErase(noticeBefore: Date, limit: number): Promise<Array<Omit<IdleAccount, 'email'>>> {
    return this.db.client().$queryRaw<Array<Omit<IdleAccount, 'email'>>>`
      SELECT id, is_admin FROM users
      WHERE status = ANY(${OPEN}::text[]) AND inactivity_notice_at IS NOT NULL AND inactivity_notice_at < ${noticeBefore}::timestamptz
        AND COALESCE(last_active_at, created_at) <= inactivity_notice_at
      ORDER BY id LIMIT ${limit}::int`;
  }

  /** Confere de novo, com a linha travada, que a conta continua parada desde o aviso. Um login ao mesmo tempo espera esta transação. */
  async stillIdle(userId: string, noticeBefore: Date): Promise<boolean> {
    const r = await this.db.client().$queryRaw<{ id: string }[]>`
      SELECT id FROM users
      WHERE id = ${userId}::uuid AND status = ANY(${OPEN}::text[]) AND inactivity_notice_at IS NOT NULL
        AND inactivity_notice_at < ${noticeBefore}::timestamptz AND COALESCE(last_active_at, created_at) <= inactivity_notice_at
      FOR UPDATE`;
    return r.length === 1;
  }

  /** Último administrador: o usuário é administrador e a equipe não tem outro administrador `active`. */
  async isLastAdmin(userId: string): Promise<boolean> {
    const r = await this.db.client().$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS n FROM users WHERE is_admin AND status = 'active' AND id <> ${userId}::uuid`;
    return r[0]!.n === 0;
  }
}
