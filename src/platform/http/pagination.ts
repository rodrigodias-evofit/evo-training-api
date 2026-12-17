import { z } from 'zod';
import { AppError } from '../errors/app-error.js';

/** Paginação por cursor das listas `{ items, nextCursor }`: o cursor é opaco (base64url) e o limite vai de 1 a 100. */
export const cursorSchema = z.string().min(1).max(200);
export const pageLimitSchema = z.coerce.number().int().min(1).max(100).default(50);

// O cursor vai no endereço, que pode ficar em registro de servidor. Por isso leva só data e id, nunca nome ou e-mail.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const encode = (v: object): string => Buffer.from(JSON.stringify(v)).toString('base64url');
function decode(cursor: string): Record<string, unknown> {
  try {
    const v: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (v !== null && typeof v === 'object') return v as Record<string, unknown>;
  } catch {
    // cai no erro abaixo
  }
  throw new AppError('VALIDATION_FAILED', 400);
}
function uuidOf(v: unknown): string {
  if (typeof v === 'string' && UUID.test(v)) return v;
  throw new AppError('VALIDATION_FAILED', 400);
}

/** Lista em ordem de data (a mais nova primeiro) e id. Cursor malformado: 400. */
export const encodeTimeCursor = (at: Date, id: string): string => encode({ at: at.toISOString(), id });
export function decodeTimeCursor(cursor: string | undefined): { at: string; id: string } | null {
  if (cursor === undefined) return null;
  const v = decode(cursor);
  const at = typeof v.at === 'string' && /^[12]\d{3}-/.test(v.at) ? new Date(v.at) : null; // ano que o banco também aceita
  if (!at || Number.isNaN(at.getTime()) || at.toISOString() !== v.at) throw new AppError('VALIDATION_FAILED', 400);
  return { at: at.toISOString(), id: uuidOf(v.id) };
}

/** Lista em outra ordem: o cursor leva só o id do último item, e a consulta busca no banco a posição dele. Cursor malformado: 400. */
export const encodeIdCursor = (id: string): string => encode({ id });
export const decodeIdCursor = (cursor: string | undefined): string | null => (cursor === undefined ? null : uuidOf(decode(cursor).id));
