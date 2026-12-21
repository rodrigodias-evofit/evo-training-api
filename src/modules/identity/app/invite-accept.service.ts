import { Injectable } from '@nestjs/common';
import { AuditService } from '../../audit/index.js';
import { newToken, parseToken } from '../../../platform/crypto/index.js';
import { Db, GateService, isUniqueViolation, raisedText } from '../../../platform/db/index.js';
import { AppError } from '../../../platform/errors/index.js';
import { InviteAcceptedBus } from '../../../platform/events/index.js';
import { maskEmail } from '../domain/invite.js';
import { rolesCsv, rolesFromFlags } from '../domain/roles.js';
import { InviteRepository } from '../infra/invite.repository.js';
import { SessionRepository } from '../infra/session.repository.js';
import { TeamUserRepository } from '../infra/team-user.repository.js';
import { TermsRepository } from '../infra/terms.repository.js';
import { UserRepository } from '../infra/user.repository.js';
import type { LoginResult } from './login.service.js';
import { PasswordService } from './password.service.js';

export interface AcceptInput {
  token: string;
  name: string;
  password: string;
  birthDate?: string;
  equipment?: string[];
  acceptedDocs: { docKind: 'terms' | 'privacy'; version: number }[];
  client: 'web' | 'mobile';
  deviceLabel?: string;
  deviceId?: string;
}

const invalid = () => new AppError('TOKEN_INVALID', 410);

/** Rotas 5 e 6 (públicas). */
@Injectable()
export class InviteAcceptService {
  constructor(
    private readonly db: Db,
    private readonly gate: GateService,
    private readonly invites: InviteRepository,
    private readonly users: UserRepository,
    private readonly teamUsers: TeamUserRepository,
    private readonly sessions: SessionRepository,
    private readonly terms: TermsRepository,
    private readonly passwords: PasswordService,
    private readonly bus: InviteAcceptedBus,
    private readonly audit: AuditService,
  ) {}

  /** Nome da equipe, papéis, e-mail mascarado e os documentos a aceitar. Convite usado, revogado, vencido ou ausente: 410. */
  async inspect(rawToken: string) {
    const parsed = parseToken(rawToken.trim());
    if (!parsed) throw invalid();
    return this.gate.inTenant(parsed.tenantId, () =>
      this.db.transaction(async () => {
        const inv = await this.invites.byTokenHash(parsed.hash);
        if (!inv || inv.state !== 'open') throw invalid();
        const docs = await this.terms.currentDocuments();
        return {
          teamName: (await this.invites.teamName()) ?? '',
          roles: { admin: inv.is_admin, coach: inv.is_coach, athlete: inv.is_athlete },
          emailMasked: maskEmail(inv.email),
          ...(inv.is_athlete ? { equipmentOptions: await this.invites.equipmentOptions() } : {}),
          documents: docs.map((d) => ({ docKind: d.doc_kind, version: d.version, bodyPt: d.body_pt })),
        };
      }),
    );
  }

  async accept(input: AcceptInput, userAgent: string | undefined): Promise<LoginResult> {
    const parsed = parseToken(input.token.trim());
    if (!parsed) throw invalid();
    const name = input.name.trim();
    if (!name) throw new AppError('VALIDATION_FAILED', 400);

    // Leitura curta antes da conta de senha: token inválido não gasta processador.
    const open = await this.gate.inTenant(parsed.tenantId, () =>
      this.db.transaction(async () => (await this.invites.byTokenHash(parsed.hash))?.state === 'open'),
    );
    if (!open) throw invalid();
    // O hash Argon2 sai antes de abrir a transação. Senha fora do tamanho segue sem hash e falha na ordem certa (passo 4).
    const passwordHash = this.passwords.isStrong(input.password) ? await this.passwords.hash(input.password) : null;

    return this.gate.inTenant(parsed.tenantId, () =>
      this.db.transaction(async () => {
        // (1) Trava a linha do convite: o segundo aceite em paralelo espera e depois encontra `used_at`.
        const inv = await this.invites.byTokenHash(parsed.hash, true);
        if (!inv || inv.state !== 'open') throw invalid();
        // (2) Versões vigentes de termos e privacidade.
        const docs = await this.terms.currentDocuments();
        for (const d of docs) {
          if (!input.acceptedDocs.some((a) => a.docKind === d.doc_kind && a.version === d.version)) throw new AppError('VALIDATION_FAILED', 422);
        }
        // (3) Aluno: data de nascimento e 18 anos completos hoje em Brasília. Nada foi gravado até aqui.
        if (inv.is_athlete) {
          if (!input.birthDate) throw new AppError('VALIDATION_FAILED', 422);
          if (!(await this.teamUsers.isAdultOnBrasiliaToday(input.birthDate))) throw new AppError('AGE_UNDER_18', 422);
        }
        if (!inv.is_athlete && input.equipment !== undefined) throw new AppError('VALIDATION_FAILED', 422);
        // (4) Senha.
        if (!passwordHash) throw new AppError('PASSWORD_WEAK', 422);
        // (5) E-mail que passou a existir depois do convite.
        if (await this.gate.userByEmail(inv.email)) throw new AppError('EMAIL_IN_USE', 409);
        // (6) Grava.
        let userId: string;
        try {
          userId = await this.teamUsers.insert({
            email: inv.email,
            name,
            passwordHash,
            isAdmin: inv.is_admin,
            isCoach: inv.is_coach,
            isAthlete: inv.is_athlete,
            birthDate: input.birthDate ?? null,
          });
        } catch (e) {
          if (isUniqueViolation(e, 'users_email_uq')) throw new AppError('EMAIL_IN_USE', 409);
          if (raisedText(e, 'AGE_UNDER_18')) throw new AppError('AGE_UNDER_18', 422); // gatilho users_adult_check: segunda barreira
          throw e;
        }
        for (const d of docs) await this.terms.accept(userId, d.doc_kind, d.version);
        await this.invites.markUsed(inv.id);
        await this.bus.emit({
          tenantId: parsed.tenantId,
          userId,
          coachId: inv.coach_id,
          isAthlete: inv.is_athlete,
          invitedBy: inv.created_by,
          equipment: input.equipment,
        }); // dentro da transação: erro do tratador desfaz o aceite
        const { token, hash } = newToken(parsed.tenantId);
        const sessionId = await this.sessions.insert({
          userId,
          tokenHash: hash,
          client: input.client,
          deviceId: input.deviceId ?? null,
          deviceLabel: input.deviceLabel ?? null,
          userAgent: userAgent ? userAgent.slice(0, 200) : null,
        });
        await this.users.touchLogin(userId);
        const profile = (await this.users.profile(userId))!;
        const actor = { kind: 'user' as const, userId, roles: rolesCsv(profile) };
        await this.audit.record('invite.accept', {
          actor,
          objectType: 'invite',
          objectId: inv.id,
          subjectUserId: userId,
          meta: { roles: { isAdmin: inv.is_admin, isCoach: inv.is_coach, isAthlete: inv.is_athlete } },
        });
        await this.audit.record('auth.login', { actor, meta: { client: input.client, sessionId } });
        return {
          token,
          user: { id: profile.id, name: profile.name, email: profile.email, roles: rolesFromFlags(profile) },
          team: { name: profile.team_name, accentHex: profile.accent_hex },
        };
      }),
    );
  }
}
