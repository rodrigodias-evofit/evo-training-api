import { z } from 'zod';

/** Paginação por cursor das listas `{ items, nextCursor }`: o cursor é opaco (base64url) e o limite vai de 1 a 100. */
export const cursorSchema = z.string().min(1).max(200);
export const pageLimitSchema = z.coerce.number().int().min(1).max(100).default(50);
