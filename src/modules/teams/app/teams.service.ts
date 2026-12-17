import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { AuditService } from '../../audit/index.js';
import { InviteMailer, InviteService } from '../../identity/index.js';
import { Db, GateService, isUniqueViolation } from '../../../platform/db/index.js';
import { AppError } from '../../../platform/errors/index.js';
import type { MailReceipt } from '../../../platform/mail/index.js';
import { nameKey } from '../../../platform/text/index.js';
import { evaluateTheme } from '../domain/contrast.js';
import { TeamRepository, type TeamRow } from '../infra/team.repository.js';

export class TeamNameTakenError extends Error {
  readonly code = 'TEAM_NAME_TAKEN';
  constructor() {
    super('nome de equipe já em uso');
  }
}

/** Uma linha só: o nome vai no assunto do e-mail, que recusa quebra de linha. */
const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();
const isUuid = (s: string) => z.uuid().safeParse(s).success;

const toDto = (t: TeamRow) => ({ id: t.id, name: t.name, accentHex: t.accent_hex ? t.accent_hex.toUpperCase() : null, timezone: t.timezone });

@Injectable()
export class TeamsService {
  constructor(
    private readonly db: Db,
    private readonly gate: GateService,
    private readonly teams: TeamRepository,
    private readonly invites: InviteService,
    private readonly mailer: InviteMailer,
    private readonly audit: AuditService,
  ) {}

  /** Comando `team:create`: grava a equipe e um convite de administrador numa transação; o e-mail sai depois. */
  async createTeam(name: string, adminEmail: string): Promise<{ tenantId: string; name: string; mail: MailReceipt | void; mailFailed: boolean }> {
    const cleanName = oneLine(name);
    if (cleanName.length < 1 || cleanName.length > 80) throw new AppError('VALIDATION_FAILED', 400);
    const key = nameKey(cleanName);
    if (!key) throw new AppError('VALIDATION_FAILED', 400);
    const id = randomUUID();
    const { token, email } = await this.gate.inTenant(id, () =>
      this.db.transaction(async () => {
        try {
          await this.teams.insert(id, cleanName, key);
        } catch (e) {
          if (isUniqueViolation(e, 'teams_name_key_uq')) throw new TeamNameTakenError();
          throw e;
        }
        const r = await this.invites.create({ email: adminEmail, roles: { isAdmin: true, isCoach: false, isAthlete: false }, createdBy: null });
        return { token: r.token, email: r.invite.email };
      }),
    );
    // Fora da transação. Se o envio falhar, a equipe e o convite ficam gravados, e o operador usa `team:invite-admin`.
    try {
      return { tenantId: id, name: cleanName, mail: await this.mailer.send(cleanName, email, token), mailFailed: false };
    } catch (e) {
      if (e instanceof AppError && e.code === 'MAIL_FAILED') return { tenantId: id, name: cleanName, mail: undefined, mailFailed: true };
      throw e;
    }
  }

  /** Comando `team:invite-admin`: sem administrador na equipe, ninguém reenvia pelo painel. Troca o convite aberto do mesmo e-mail. */
  async inviteAdmin(tenantId: string, adminEmail: string): Promise<{ name: string; mail: MailReceipt | void }> {
    if (!isUuid(tenantId)) throw new AppError('NOT_FOUND', 404);
    const { name, email, token } = await this.gate.inTenant(tenantId, () =>
      this.db.transaction(async () => {
        const team = await this.teams.findCurrent();
        if (!team) throw new AppError('NOT_FOUND', 404);
        const r = await this.invites.create(
          { email: adminEmail, roles: { isAdmin: true, isCoach: false, isAthlete: false }, createdBy: null },
          { resend: true },
        );
        return { name: team.name, email: r.invite.email, token: r.token };
      }),
    );
    return { name, mail: await this.mailer.send(name, email, token) };
  }

  get() {
    return this.db.transaction(async () => {
      const t = await this.teams.findCurrent();
      if (!t) throw new AppError('NOT_FOUND', 404);
      return toDto(t);
    });
  }

  update(body: { name?: string; accentHex?: string | null }) {
    if (body.name === undefined && body.accentHex === undefined) throw new AppError('VALIDATION_FAILED', 400);
    const name = body.name === undefined ? undefined : oneLine(body.name);
    if (name !== undefined && (name.length < 1 || name.length > 80)) throw new AppError('VALIDATION_FAILED', 400);
    const key = name === undefined ? undefined : nameKey(name);
    if (key !== undefined && !key) throw new AppError('VALIDATION_FAILED', 400);
    const accent = body.accentHex === undefined || body.accentHex === null ? body.accentHex : body.accentHex.toUpperCase();
    if (typeof accent === 'string' && !evaluateTheme(accent).ok) throw new AppError('THEME_LOW_CONTRAST', 422); // nada é salvo
    return this.db.transaction(async () => {
      let row: TeamRow;
      try {
        row = await this.teams.update(name, key, accent);
      } catch (e) {
        if (isUniqueViolation(e, 'teams_name_key_uq')) throw new AppError('CONFLICT', 409);
        throw e;
      }
      const fields = [...(name !== undefined ? ['name'] : []), ...(accent !== undefined ? ['accentHex'] : [])];
      await this.audit.record('team.update', { objectType: 'team', objectId: row.id, meta: { fields } });
      return toDto(row);
    });
  }
}
