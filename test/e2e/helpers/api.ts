// Cliente mínimo da API real para os testes de ponta a ponta. Cada caminho é conferido contra contract/openapi.json:
// um caminho que não existe no contrato faz o teste falhar (ninguém inventa rota).
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('../../..', import.meta.url).pathname;
const openapi = JSON.parse(readFileSync(join(root, 'contract', 'openapi.json'), 'utf8')) as { paths: Record<string, Record<string, unknown>> };
const ROUTES = Object.entries(openapi.paths).flatMap(([tpl, ops]) =>
  Object.keys(ops).map((m) => ({ method: m.toUpperCase(), re: new RegExp(`^${tpl.replace(/\{[^}]+\}/g, '[^/]+')}$`) })),
);

/** Lança erro se método e caminho não estão no contrato. */
export function assertRoute(method: string, path: string): void {
  const bare = path.split('?')[0]!;
  if (!ROUTES.some((r) => r.method === method && r.re.test(bare))) throw new Error(`rota fora do contrato: ${method} ${bare}`);
}

export interface Opts { token?: string; idempotencyKey?: string | true; ifMatch?: string | number; ifNoneMatch?: string; raw?: boolean }
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- corpo da resposta varia por rota; cada teste confere o formato
export interface Res<T = any> { status: number; body: T; headers: Headers; bytes?: Buffer }

export function makeApi(base: string) {
  async function call<T>(method: string, path: string, body?: unknown, o: Opts = {}): Promise<Res<T>> {
    assertRoute(method, path);
    const h: Record<string, string> = { accept: o.raw ? '*/*' : 'application/json' };
    if (body !== undefined) h['content-type'] = 'application/json';
    if (o.token) h.authorization = `Bearer ${o.token}`;
    if (o.idempotencyKey) h['idempotency-key'] = o.idempotencyKey === true ? randomUUID() : o.idempotencyKey;
    if (o.ifMatch !== undefined) h['if-match'] = String(o.ifMatch);
    if (o.ifNoneMatch) h['if-none-match'] = o.ifNoneMatch;
    const r = await fetch(`${base}${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
    if (o.raw) {
      const bytes = Buffer.from(await r.arrayBuffer());
      return { status: r.status, body: null as T, headers: r.headers, bytes };
    }
    const text = await r.text();
    let parsed: unknown = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = text;
    }
    return { status: r.status, body: parsed as T, headers: r.headers };
  }
  const api = {
    get: <T>(path: string, o?: Opts) => call<T>('GET', path, undefined, o),
    post: <T>(path: string, body?: unknown, o?: Opts) => call<T>('POST', path, body ?? {}, o),
    put: <T>(path: string, body?: unknown, o?: Opts) => call<T>('PUT', path, body ?? {}, o),
    delete: <T>(path: string, o?: Opts) => call<T>('DELETE', path, undefined, o),
    /** Entra com a senha de teste. 429 (30 entradas por minuto por IP) espera e tenta de novo. */
    async login(email: string, password = 'senha-de-teste-10', client: 'web' | 'mobile' = 'web'): Promise<string> {
      for (let i = 0; i < 10; i++) {
        const r = await call<{ token: string; error?: { retryAfterSec: number | null } }>('POST', '/v1/auth/login', { email, password, client });
        if (r.status === 200) return r.body.token;
        if (r.status !== 429) throw new Error(`login ${email}: ${r.status}`);
        await sleep(1000 * (r.body.error?.retryAfterSec ?? 5));
      }
      throw new Error(`login ${email}: limitado depois de 10 tentativas`);
    },
    /** Rota 61: espera o pedido de IA terminar (succeeded ou failed). */
    async pollAiRequest(requestId: string, token: string, timeoutMs = 90_000) {
      return waitFor(async () => {
        const r = await api.get<{ status: string; failureCode: string | null; versionId: string | null }>(`/v1/ai-requests/${requestId}`, { token });
        return r.status === 200 && (r.body.status === 'succeeded' || r.body.status === 'failed') ? r.body : undefined;
      }, { timeoutMs, everyMs: 250 });
    },
  };
  return api;
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Repete `fn` até devolver valor diferente de undefined, ou estoura o prazo. */
export async function waitFor<T>(fn: () => Promise<T | undefined>, { timeoutMs, everyMs = 250 }: { timeoutMs: number; everyMs?: number }): Promise<T> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const v = await fn();
    if (v !== undefined) return v;
    if (Date.now() > until) throw new Error(`waitFor: prazo de ${timeoutMs} ms estourado`);
    await sleep(everyMs);
  }
}
