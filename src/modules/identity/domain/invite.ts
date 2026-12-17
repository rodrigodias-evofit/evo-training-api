export type InviteState = 'open' | 'used' | 'revoked' | 'expired';
export interface InviteRoles {
  admin: boolean;
  coach: boolean;
  athlete: boolean;
}
export interface InviteDto {
  id: string;
  email: string;
  roles: InviteRoles;
  coachId: string | null;
  state: InviteState;
  createdAt: string;
  expiresAt: string;
  usedAt: string | null;
  revokedAt: string | null;
}
export const INVITE_TTL_HOURS = 72; // igual a make_interval(hours => 72) em invite.repository.ts
export const RESET_TTL_HOURS = 1; // igual a make_interval(hours => 1) em password-reset.repository.ts

/** Papéis permitidos num convite: pelo menos um; aluno nunca com administrador ou treinador. */
export function rolesAreValid(r: InviteRoles): boolean {
  if (!r.admin && !r.coach && !r.athlete) return false;
  if (r.athlete && (r.admin || r.coach)) return false;
  return true;
}

/** Primeira letra, `***`, `@` e o domínio: `a***@exemplo.test`. */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at < 1) return '***';
  return `${email[0]}***@${email.slice(at + 1)}`;
}


export function encodeCursor(createdAt: Date, id: string): string {
  return Buffer.from(JSON.stringify({ createdAt: createdAt.toISOString(), id })).toString('base64url');
}
export function decodeCursor(cursor: string): { createdAt: string; id: string } | null {
  try {
    const v = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as { createdAt?: unknown; id?: unknown };
    if (typeof v.createdAt !== 'string' || typeof v.id !== 'string') return null;
    if (Number.isNaN(Date.parse(v.createdAt)) || !/^[0-9a-f-]{36}$/i.test(v.id)) return null;
    return { createdAt: v.createdAt, id: v.id };
  } catch {
    return null;
  }
}
