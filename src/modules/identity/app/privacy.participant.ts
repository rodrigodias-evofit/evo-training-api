import { Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';
import type { ErasePhase, ExportEntry, PersonalDataParticipant } from '../../../platform/privacy/index.js';

/**
 * Participante de dados pessoais do módulo `identity` (HIST-ET-027). Exporta a conta (sem hash de senha) e os aceites de termos.
 * Fase `rest`: sessões, reinícios de senha, convites do e-mail do aluno ou feitos por ele e chaves de idempotência dele ou cuja resposta guardada
 * cita o id ou o e-mail dele (a resposta guardada pode ter dado).
 * Ficam (L-8): `users` (vira marcador por ACCOUNT_LIFECYCLE.markErased, chamado pelo orquestrador), `terms_acceptances` e `audit_log` (só ids e datas).
 * Fica também `access_ip_log` (registro de acesso, Marco Civil, art. 15): obrigação legal de 6 meses; o trabalho diário `ops.retention` apaga depois.
 */
@Injectable()
export class IdentityPrivacyParticipant implements PersonalDataParticipant {
  readonly module = 'identity';
  readonly tables = ['sessions', 'password_resets', 'invites', 'idempotency_keys'] as const;
  readonly keeps = ['users', 'terms_acceptances', 'audit_log', 'access_ip_log'] as const;
  readonly order = 110;

  constructor(private readonly db: Db) {}

  async *export(athleteId: string): AsyncIterable<ExportEntry> {
    const account = await this.db.transaction(() => this.db.client().$queryRaw<
      { name: string; email: string; is_admin: boolean; is_coach: boolean; is_athlete: boolean; birth_date: string | null; created_at: Date }[]
    >`SELECT name, email, is_admin, is_coach, is_athlete, birth_date::text AS birth_date, created_at FROM users WHERE id = ${athleteId}::uuid`);
    const u = account[0];
    yield {
      path: 'conta',
      json: u
        ? {
            nome: u.name, email: u.email,
            papeis: [u.is_admin && 'administrador', u.is_coach && 'treinador', u.is_athlete && 'aluno'].filter(Boolean),
            dataNascimento: u.birth_date, criadaEm: u.created_at.toISOString(),
          }
        : null,
    };
    const terms = await this.db.transaction(() => this.db.client().$queryRaw<{ doc_kind: string; version: number; accepted_at: Date }[]>`
      SELECT doc_kind, version::int AS version, accepted_at FROM terms_acceptances WHERE user_id = ${athleteId}::uuid ORDER BY accepted_at, id`);
    yield { path: 'termos', json: terms.map((t) => ({ documento: t.doc_kind, versao: t.version, aceitoEm: t.accepted_at.toISOString() })) };
  }

  async erase(athleteId: string, phase: ErasePhase): Promise<void> {
    if (phase !== 'rest') return;
    const c = this.db.client();
    await c.$executeRaw`DELETE FROM sessions WHERE user_id = ${athleteId}::uuid`;
    await c.$executeRaw`DELETE FROM password_resets WHERE user_id = ${athleteId}::uuid`;
    await c.$executeRaw`
      DELETE FROM invites
      WHERE created_by = ${athleteId}::uuid
         OR lower(email) = (SELECT lower(email) FROM users WHERE id = ${athleteId}::uuid)`;
    // A resposta guardada de OUTRO usuário também pode trazer o aluno: o convite que o administrador criou guarda o e-mail dele (HIST-ET-028,
    // achado do ciclo completo). Sai toda chave da equipe cuja resposta cita o id ou o e-mail do aluno (comparação exata, sem curinga).
    // O nome do aluno vem sempre junto do id dele nas respostas. Perder a resposta guardada só faz uma repetição em 24 h rodar de novo.
    await c.$executeRaw`
      DELETE FROM idempotency_keys
      WHERE user_id = ${athleteId}::uuid
         OR strpos(response_body::text, ${athleteId}) > 0
         OR strpos(lower(response_body::text), (SELECT lower(email) FROM users WHERE id = ${athleteId}::uuid)) > 0`;
  }
}
