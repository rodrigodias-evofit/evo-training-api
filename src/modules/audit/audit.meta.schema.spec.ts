import { describe, expect, it } from 'vitest';
import { AUDIT_ACTIONS, type AuditAction } from './audit.actions.js';
import { auditMetaSchemas } from './audit.meta.schema.js';

const ID = '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';
const roles = { isAdmin: true, isCoach: false, isAthlete: false };
const valid: Record<AuditAction, Record<string, unknown>> = {
  'auth.login': { client: 'web', sessionId: ID },
  'auth.login_failed': { client: 'mobile', locked: false },
  'auth.logout': { sessionId: ID },
  'auth.password_reset': { phase: 'changed' },
  'user.role_change': { isAdmin: true, isCoach: false, prevIsAdmin: false, prevIsCoach: true },
  'user.disable': { to: 'disabled' },
  'link.change': { fromCoachId: null, toCoachId: ID },
  'invite.create': { roles, resend: false },
  'invite.accept': { roles },
  'week.approve': { versionNo: 2 },
  'week.change_decision': { decision: 'confirmed', count: 3 },
  'consent.grant': { kind: 'health', textVersion: 1 },
  'consent.decline': { kind: 'album', textVersion: 1 },
  'consent.revoke': { kind: 'health_diary', textVersion: 1, eraseData: false },
  'access.health_read': { consents: ['health'], reason: 'consulta da semana' },
  'access.photo_view': { purpose: 'meal' },
  'export.request': {},
  'export.download': { exportId: ID },
  'account.erase': {},
  'flag.change': { key: 'real_photo_ai', enabled: true },
  'authz.denied': { rule: 'roles', method: 'GET', route: '/v1/x' },
  'ai.call': { kind: 'week', status: 'ok', costMicro: 10, model: 'm' },
  'team.update': { fields: ['name'] },
  'audit.export': { from: '2027-01-01', to: '2027-01-31', actorId: ID, action: 'access.health_read' },
  'audit.purge': { olderThanDays: 1825, deleted: 10 },
  'audit.retention': { auditMonths: 6, auditDeleted: 3, accessMonths: 6, accessDeleted: 2 },
};

describe('esquemas de meta da auditoria', () => {
  it('são 26 ações e todas têm esquema e um caso válido', () => {
    expect(AUDIT_ACTIONS).toHaveLength(26);
    expect(Object.keys(auditMetaSchemas).sort()).toEqual([...AUDIT_ACTIONS].sort());
    expect(Object.keys(valid).sort()).toEqual([...AUDIT_ACTIONS].sort());
  });
  it.each(AUDIT_ACTIONS)('%s: aceita o caso válido e reprova chave a mais', (action) => {
    expect(auditMetaSchemas[action].safeParse(valid[action]).success).toBe(true);
    expect(auditMetaSchemas[action].safeParse({ ...valid[action], email: 'a@exemplo.test' }).success).toBe(false);
  });
  it('auth.login grava só client e sessionId', () => {
    expect(auditMetaSchemas['auth.login'].safeParse({ client: 'web', sessionId: ID, ip: '1.2.3.4' }).success).toBe(false);
    expect(auditMetaSchemas['auth.login'].safeParse({ client: 'web' }).success).toBe(false);
  });
  it('audit.retention aceita só prazos de 6 a 120 meses e quantidades inteiras; account.erase aceita só reason inactive', () => {
    const r = auditMetaSchemas['audit.retention'];
    expect(r.safeParse({ auditMonths: 5, auditDeleted: 1, accessMonths: 6, accessDeleted: 0 }).success).toBe(false);
    expect(r.safeParse({ auditMonths: 6, auditDeleted: -1, accessMonths: 6, accessDeleted: 0 }).success).toBe(false);
    expect(r.safeParse({ auditMonths: 6, auditDeleted: 1, accessMonths: 6 }).success).toBe(false);
    expect(auditMetaSchemas['account.erase'].safeParse({ reason: 'inactive' }).success).toBe(true);
    expect(auditMetaSchemas['account.erase'].safeParse({ reason: 'outro' }).success).toBe(false);
  });
  it('audit.purge aceita só dias de corte (1825 a 36500) e quantidade inteira', () => {
    const p = auditMetaSchemas['audit.purge'];
    expect(p.safeParse({ olderThanDays: 1824, deleted: 1 }).success).toBe(false);
    expect(p.safeParse({ olderThanDays: 1825, deleted: -1 }).success).toBe(false);
    expect(p.safeParse({ olderThanDays: 1825 }).success).toBe(false);
  });
});
