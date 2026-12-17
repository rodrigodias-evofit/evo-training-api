export interface RoleFlags {
  is_admin: boolean;
  is_coach: boolean;
  is_athlete: boolean;
}
export const rolesFromFlags = (f: RoleFlags) => ({ admin: f.is_admin, coach: f.is_coach, athlete: f.is_athlete });
/** Lista de papéis separada por vírgula, como o audit_log guarda (`admin,coach`). */
export const rolesCsv = (f: RoleFlags): string =>
  [f.is_admin && 'admin', f.is_coach && 'coach', f.is_athlete && 'athlete'].filter(Boolean).join(',');

export const SESSION_TTL_DAYS = 180;
export const EMAIL_LOCK_LIMIT = 5;
export const IP_LOCK_LIMIT = 50;
