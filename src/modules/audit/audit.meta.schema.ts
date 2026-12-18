import { z } from 'zod';
import { AUDIT_ACTIONS, type AuditAction } from './audit.actions.js';

// Esquemas fechados: as histórias seguintes só usam, não alteram. Nunca há e-mail, IP, token nem senha aqui.
const id = z.string().uuid();
const roles = z.object({ isAdmin: z.boolean(), isCoach: z.boolean(), isAthlete: z.boolean() }).strict();
const kind = z.enum(['health', 'meal_ai', 'album', 'album_coach', 'bodyfat', 'health_diary']);
export const auditMetaSchemas: Record<AuditAction, z.ZodType> = {
  'auth.login': z.object({ client: z.enum(['web', 'mobile']), sessionId: id }).strict(),
  'auth.login_failed': z.object({ client: z.enum(['web', 'mobile']), locked: z.boolean() }).strict(),
  'auth.logout': z.object({ sessionId: id }).strict(),
  'auth.password_reset': z.object({ phase: z.enum(['requested', 'confirmed', 'changed']) }).strict(),
  'user.role_change': z.object({ isAdmin: z.boolean(), isCoach: z.boolean(), prevIsAdmin: z.boolean(), prevIsCoach: z.boolean() }).strict(),
  'user.disable': z.object({ to: z.enum(['disabled', 'active']) }).strict(), // reativar também usa esta ação
  'link.change': z.object({ fromCoachId: id.nullable(), toCoachId: id }).strict(),
  // adultConfirmed: só no convite de aluno com a confirmação de 18 anos ou mais (quem = actor_id, quando = occurred_at).
  'invite.create': z.object({ roles, resend: z.boolean(), adultConfirmed: z.literal(true).optional() }).strict(),
  'invite.accept': z.object({ roles }).strict(),
  'week.approve': z.object({ versionNo: z.number().int() }).strict(),
  'week.change_decision': z.object({ decision: z.enum(['confirmed', 'reverted']), count: z.number().int() }).strict(),
  'consent.grant': z.object({ kind, textVersion: z.number().int() }).strict(),
  'consent.decline': z.object({ kind, textVersion: z.number().int() }).strict(),
  'consent.revoke': z.object({ kind, textVersion: z.number().int(), eraseData: z.boolean() }).strict(),
  'access.health_read': z.object({ consents: z.array(kind).max(6), reason: z.string().max(60) }).strict(),
  'access.photo_view': z.object({ purpose: z.enum(['meal', 'album']) }).strict(),
  'export.request': z.object({}).strict(),
  'export.download': z.object({ exportId: id }).strict(),
  // `reason: 'inactive'`: o trabalho diário de retenção apagou a conta parada (ator `system`). Sem `reason`: pedido do titular (rota 101).
  'account.erase': z.object({ reason: z.enum(['inactive']).optional() }).strict(),
  'flag.change': z.object({ key: z.enum(['real_photo_ai', 'body_fat_estimate']), enabled: z.boolean() }).strict(),
  'authz.denied': z.object({ rule: z.string().max(60), method: z.string().max(10), route: z.string().max(120) }).strict(),
  'ai.call': z.object({ kind: z.enum(['week', 'meal', 'bodyfat_demo']), status: z.string().max(20), costMicro: z.number().int().optional(), model: z.string().max(80).optional() }).strict(),
  'team.update': z.object({ fields: z.array(z.string().max(30)).max(10) }).strict(),
  // HIST-ET-028, rota 26: só os filtros da exportação (datas, ids e a ação), nunca o conteúdo exportado
  'audit.export': z.object({ from: z.iso.date(), to: z.iso.date(), actorId: id.optional(), subjectId: id.optional(), action: z.enum(AUDIT_ACTIONS).optional() }).strict(),
  // comando audit:purge --confirm: só os dias de corte e a quantidade apagada, nunca o conteúdo das linhas
  'audit.purge': z.object({ olderThanDays: z.number().int().min(1825).max(36500), deleted: z.number().int().min(0) }).strict(),
  // trabalho diário ops.retention: prazo em meses e quantas linhas da equipe saíram (auditoria e registro de acesso), nunca o conteúdo
  'audit.retention': z.object({
    auditMonths: z.number().int().min(6).max(120), auditDeleted: z.number().int().min(0),
    accessMonths: z.number().int().min(6).max(120), accessDeleted: z.number().int().min(0),
  }).strict(),
};
