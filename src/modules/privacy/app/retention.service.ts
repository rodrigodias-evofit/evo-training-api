import { Inject, Injectable, Logger } from '@nestjs/common';
import { Clock } from '../../../platform/clock/index.js';
import { ENV, type Env } from '../../../platform/config/index.js';
import { Db, GateService } from '../../../platform/db/index.js';
import { MAIL_SENDER, type MailSender } from '../../../platform/mail/index.js';
import { AuditService } from '../../audit/index.js';
import { RetentionRepository } from '../infra/retention.repository.js';
import { EraseService } from './erase.service.js';
import { brDate, inactivityMail } from './retention-mail.pt-BR.js';

const DAY_MS = 24 * 3600_000;
/** Linhas apagadas por lote (uma transação curta por lote). */
export const RETENTION_BATCH = 5000;
/** Contas tratadas por equipe em cada execução (aviso e apagamento). O que sobrar fica para o dia seguinte. */
export const RETENTION_ACCOUNTS_PER_RUN = 200;

/** `now` menos `n` meses do calendário (UTC). */
export const monthsBefore = (now: Date, n: number): Date => {
  const d = new Date(now);
  d.setUTCMonth(d.getUTCMonth() - n);
  return d;
};

/**
 * Trabalho diário de retenção (`ops.retention`), registrado no RetentionRegistry: roda em toda equipe, ativa ou desativada.
 * Prazos (aprovados pelo dono em 18/12/2026; variáveis RETENTION_*, nunca abaixo do mínimo):
 * - `privacy.retention.access`: registro de acesso (IP) com mais de 6 meses sai.
 * - `privacy.retention.audit`: auditoria da equipe com mais de 6 meses sai; a ação `audit.retention` grava quantas linhas saíram.
 *   A auditoria do operador (`tenant_id` nulo) sai na função global `privacy.retention.audit_operator`, só com a contagem no registro de log.
 * - `privacy.retention.inactive`: conta sem atividade há 12 meses recebe um aviso por e-mail, uma vez só (`users.inactivity_notice_at`).
 *   Se continuar parada 30 dias depois do aviso, a conta é apagada pelo mesmo caminho do pedido do titular (EraseService).
 *   Atividade = login ou uso da API autenticada (`users.last_active_at`). Atividade depois do aviso cancela o apagamento.
 *   Último administrador (nenhum outro administrador `active` na equipe): não recebe aviso nem é apagado; o registro de log
 *   leva o alerta `RETENTION alert=LAST_ADMIN_INACTIVE` para o operador.
 * - `privacy.retention.proofs`: prova de aceite (`consents`, `terms_acceptances`) de conta apagada há mais de 5 anos sai, com o pedido de
 *   apagamento e o marcador da conta.
 * O registro de log leva só contagens, nunca id, e-mail ou IP. O e-mail sai fora de transação; a data do aviso é gravada depois do envio.
 */
@Injectable()
export class RetentionSweep {
  private readonly log = new Logger('RetentionSweep');

  constructor(
    private readonly db: Db,
    private readonly gate: GateService,
    private readonly repo: RetentionRepository,
    private readonly erase: EraseService,
    private readonly audit: AuditService,
    private readonly clock: Clock,
    @Inject(ENV) private readonly env: Env,
    @Inject(MAIL_SENDER) private readonly mail: MailSender,
  ) {}

  /** Registro de acesso (IP) e auditoria da equipe. Uma linha `audit.retention` quando alguma linha saiu. */
  async accessAndAudit(): Promise<void> {
    const now = this.clock.now();
    const accessMonths = this.env.RETENTION_ACCESS_MONTHS;
    const auditMonths = this.env.RETENTION_AUDIT_MONTHS;
    const accessDeleted = await this.batches((limit) => this.repo.purgeAccess(monthsBefore(now, accessMonths), limit));
    const auditDeleted = await this.batches((limit) => this.repo.purgeAudit(monthsBefore(now, auditMonths), limit));
    if (accessDeleted + auditDeleted > 0) {
      await this.db.transaction(() =>
        this.audit.record('audit.retention', { actor: { kind: 'system' }, meta: { auditMonths, auditDeleted, accessMonths, accessDeleted } }),
      );
    }
    this.log.log(`RETENTION privacy: access_deleted=${accessDeleted} audit_deleted=${auditDeleted}`);
  }

  /** Auditoria do operador (`tenant_id` nulo). Sem equipe: roda uma vez por execução, depois das equipes. */
  async auditOperator(): Promise<void> {
    const before = monthsBefore(this.clock.now(), this.env.RETENTION_AUDIT_MONTHS);
    let total = 0;
    for (;;) {
      const n = await this.gate.retentionAuditOperator(before, RETENTION_BATCH);
      total += n;
      if (n < RETENTION_BATCH) break;
    }
    this.log.log(`RETENTION privacy: operator_audit_deleted=${total}`);
  }

  /** Conta parada: cancela o aviso de quem voltou, envia o aviso novo e apaga a conta avisada há 30 dias que continua parada. */
  async inactive(): Promise<void> {
    const now = this.clock.now();
    const months = this.env.RETENTION_INACTIVE_MONTHS;
    const graceMs = this.env.RETENTION_INACTIVE_GRACE_DAYS * DAY_MS;
    const idleBefore = monthsBefore(now, months);
    const noticeBefore = new Date(now.getTime() - graceMs);
    let lastAdmin = 0;
    const cancelled = await this.db.transaction(() => this.repo.cancelNotices());

    // 1. Aviso. O e-mail sai fora de transação; a data só é gravada depois do envio (falha no envio: tenta de novo no dia seguinte).
    let notices = 0;
    let mailFailed = 0;
    const toNotify = await this.db.transaction(() => this.repo.toNotify(idleBefore, RETENTION_ACCOUNTS_PER_RUN));
    for (const u of toNotify) {
      if (u.is_admin && (await this.db.transaction(() => this.repo.isLastAdmin(u.id)))) {
        lastAdmin += 1;
        continue;
      }
      try {
        await this.mail.send({
          to: u.email,
          subject: inactivityMail.subject,
          text: inactivityMail.body(this.env.WEB_BASE_URL, months, brDate(new Date(now.getTime() + graceMs))),
        });
      } catch (e) {
        if ((e as { code?: string })?.code === 'TX_OPEN_DURING_EXTERNAL_CALL') throw e; // erro de programa, não de envio
        mailFailed += 1;
        continue;
      }
      if (await this.db.transaction(() => this.repo.markNotified(u.id, idleBefore, now))) notices += 1;
    }

    // 2. Apagamento: 30 dias depois do aviso, sem atividade nova. Mesmo caminho da rota 101 (pedido, `erasing`, trabalho `privacy.erase`).
    let erased = 0;
    const toErase = await this.db.transaction(() => this.repo.toErase(noticeBefore, RETENTION_ACCOUNTS_PER_RUN));
    for (const u of toErase) {
      const outcome = await this.db.transaction(async () => {
        if (!(await this.repo.stillIdle(u.id, noticeBefore))) return 'active';
        if (u.is_admin && (await this.repo.isLastAdmin(u.id))) return 'last_admin';
        return (await this.erase.beginForInactivity(u.id)) ? 'erased' : 'open';
      });
      if (outcome === 'erased') erased += 1;
      if (outcome === 'last_admin') lastAdmin += 1;
    }

    if (lastAdmin > 0) this.log.warn(`RETENTION alert=LAST_ADMIN_INACTIVE count=${lastAdmin}`);
    if (mailFailed > 0) this.log.warn(`RETENTION errorCode=MAIL_FAILED count=${mailFailed}`);
    this.log.log(`RETENTION privacy: inactive_cancelled=${cancelled} inactive_notices=${notices} inactive_erasures=${erased} last_admin_kept=${lastAdmin}`);
  }

  /** Prova de aceite de conta apagada há mais de 5 anos. */
  async proofs(): Promise<void> {
    const before = new Date(this.clock.now());
    before.setUTCFullYear(before.getUTCFullYear() - this.env.RETENTION_PROOF_YEARS);
    const total = { accounts: 0, markers: 0, consents: 0, terms: 0 };
    for (;;) {
      const r = await this.db.transaction(() => this.repo.purgeProofs(before, RETENTION_ACCOUNTS_PER_RUN));
      total.accounts += r.accounts;
      total.markers += r.markers;
      total.consents += r.consents;
      total.terms += r.terms;
      if (r.accounts < RETENTION_ACCOUNTS_PER_RUN) break;
    }
    this.log.log(`RETENTION privacy: proof_accounts=${total.accounts} proof_markers=${total.markers} proof_consents=${total.consents} proof_terms=${total.terms}`);
  }

  /** Repete o lote, uma transação curta por lote, até sobrar menos que um lote. */
  private async batches(purge: (limit: number) => Promise<number>): Promise<number> {
    let total = 0;
    for (;;) {
      const n = await this.db.transaction(() => purge(RETENTION_BATCH));
      total += n;
      if (n < RETENTION_BATCH) return total;
    }
  }
}
