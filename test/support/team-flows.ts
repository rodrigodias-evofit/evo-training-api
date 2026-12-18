/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// Ajudas dos testes de equipe, convite e redefinição: ler .eml, tirar o token do corpo e chamar a API.
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { api, type ApiResult } from './app.js';

export const newMailDir = (): string => mkdtempSync(join(tmpdir(), 'evo-mail-'));

export interface Mail {
  file: string;
  to: string;
  raw: string;
  body: string;
}
export function mails(dir: string): Mail[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith('.eml'))
    .sort()
    .map((f) => {
      const raw = readFileSync(join(dir, f), 'utf8');
      return { file: join(dir, f), to: /^To: (.*)$/m.exec(raw)![1]!.trim(), raw, body: raw.split('\r\n\r\n').slice(1).join('\r\n\r\n') };
    });
}
export const mailsTo = (dir: string, email: string): Mail[] => mails(dir).filter((m) => m.to === email);
const TOKEN = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.[A-Za-z0-9_-]{40,64}';
export const inviteTokenOf = (m: Mail): string => new RegExp(`/invite/(${TOKEN})`).exec(m.body)![1]!;
export const resetTokenOf = (m: Mail): string => new RegExp(`/reset\\?token=(${TOKEN})`).exec(m.body)![1]!;

export interface InviteBody {
  email: string;
  roles: { admin: boolean; coach: boolean; athlete: boolean };
  coachId?: string;
  adultConfirmed?: boolean;
}
export const COACH_ROLES = { admin: false, coach: true, athlete: false };
export const ATHLETE_ROLES = { admin: false, coach: false, athlete: true };
export const ADMIN_ROLES = { admin: true, coach: false, athlete: false };

/** Convite de aluno sem o campo `adultConfirmed` sai com `adultConfirmed: true` (quem convida confirma 18 anos ou mais). Para testar a falta, mande o campo. */
export const createInvite = (app: INestApplication, token: string, body: InviteBody, key: string = randomUUID()): Promise<ApiResult<any>> =>
  api(app, 'POST', '/v1/team/invites', {
    token,
    body: body.roles.athlete && !('adultConfirmed' in body) ? { ...body, adultConfirmed: true } : body,
    headers: { 'idempotency-key': key },
  });

export const acceptBody = (token: string, over: Record<string, unknown> = {}) => ({
  token,
  name: 'Pessoa Exemplo',
  password: 'senha-nova-bem-longa',
  acceptedDocs: [
    { docKind: 'terms', version: 1 },
    { docKind: 'privacy', version: 1 },
  ],
  client: 'web',
  ...over,
});

/** Data AAAA-MM-DD relativa a "hoje em Brasília" segundo o banco. */
export async function brasiliaDate(c: { query: (q: string) => Promise<{ rows: Array<{ d: string }> }> }, offset: string): Promise<string> {
  const r = await c.query(`SELECT to_char(((now() AT TIME ZONE 'America/Sao_Paulo')::date + interval '${offset}')::date, 'YYYY-MM-DD') AS d`);
  return r.rows[0]!.d;
}
