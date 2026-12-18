export const AUDIT_ACTIONS = [
  'auth.login', 'auth.login_failed', 'auth.logout', 'auth.password_reset', 'user.role_change', 'user.disable',
  'link.change', 'invite.create', 'invite.accept', 'week.approve', 'week.change_decision', 'consent.grant',
  'consent.decline', 'consent.revoke', 'access.health_read', 'access.photo_view', 'export.request',
  'export.download', 'account.erase', 'flag.change', 'authz.denied', 'ai.call', 'team.update',
  'audit.export', // HIST-ET-028: rota 26
  'audit.purge', // comando do operador audit:purge --confirm; linha sem equipe (tenant_id nulo)
  'audit.retention', // trabalho diário ops.retention: quantas linhas de auditoria e de registro de acesso saíram na equipe
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];
