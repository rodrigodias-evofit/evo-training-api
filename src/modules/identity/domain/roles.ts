export interface RoleFlags {
  is_admin: boolean;
  is_coach: boolean;
  is_athlete: boolean;
}
export const rolesFromFlags = (f: RoleFlags) => ({ admin: f.is_admin, coach: f.is_coach, athlete: f.is_athlete });
/** Lista de papéis separada por vírgula, como o audit_log guarda (`admin,coach`). */
export const rolesCsv = (f: RoleFlags): string =>
  [f.is_admin && 'admin', f.is_coach && 'coach', f.is_athlete && 'athlete'].filter(Boolean).join(',');

/**
 * Vencimento absoluto da sessão, por cliente. O navegador pode ser de uso comum: a sessão da web vence em 30 dias.
 * O aplicativo fica no aparelho do aluno: 180 dias. As duas caem antes com 30 dias sem uso (auth.guard.ts).
 */
export const SESSION_TTL_DAYS = { web: 30, mobile: 180 } as const;
export const EMAIL_LOCK_LIMIT = 5;
export const IP_LOCK_LIMIT = 50;
