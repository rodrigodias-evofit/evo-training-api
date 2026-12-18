// Confere contract/openapi.json contra os controladores registrados: rota, método, público ou autenticado, papel e código de sucesso.
import type { ExecutionContext, Type } from '@nestjs/common';
import { HTTP_CODE_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants.js';
import { RequestMethod } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { featureModules } from './modules.js';
import { messages } from './platform/errors/index.js';
import { HttpModule } from './platform/http/index.js';
import { PUBLIC_KEY, ROLES_KEY } from './platform/http/decorators.js';
import { buildThrottlers } from './platform/http/http.module.js';
import type { SessionLookup } from './platform/http/session-lookup.js';
import { rateLimitIp } from './platform/http/client-ip.js';
import { openapi, type Json } from './testing/contract-compare.js';
import { pendingS3, pendingS4 } from '../test/authz/matrix.js';

interface Route { key: string; isPublic: boolean; roles: string[]; successStatus: number; controller: string }

const verb = (m: number) => RequestMethod[m]!.toLowerCase();
const norm = (p: string) => '/' + p.split('/').filter(Boolean).join('/').replace(/:([A-Za-z]+)/g, '{$1}');

function routesOf(controller: Type<unknown>): Route[] {
  const base = Reflect.getMetadata(PATH_METADATA, controller) as string;
  const out: Route[] = [];
  for (const name of Object.getOwnPropertyNames(controller.prototype)) {
    const handler = (controller.prototype as Record<string, unknown>)[name] as object;
    if (name === 'constructor' || typeof handler !== 'function') continue;
    const m = Reflect.getMetadata(METHOD_METADATA, handler) as number | undefined;
    if (m === undefined) continue;
    const sub = Reflect.getMetadata(PATH_METADATA, handler) as string;
    const meta = <T>(k: string) => (Reflect.getMetadata(k, handler) ?? Reflect.getMetadata(k, controller)) as T | undefined;
    out.push({
      key: `${verb(m)} ${norm(`${base}/${sub}`)}`,
      isPublic: meta<boolean>(PUBLIC_KEY) === true,
      roles: [...(meta<string[]>(ROLES_KEY) ?? [])].sort(),
      successStatus: (Reflect.getMetadata(HTTP_CODE_METADATA, handler) as number | undefined) ?? (m === RequestMethod.POST ? 201 : 200),
      controller: controller.name,
    });
  }
  return out;
}

const controllers = [HttpModule, ...featureModules].flatMap((m) => (Reflect.getMetadata('controllers', m) ?? []) as Type<unknown>[]);
const routes = controllers.flatMap(routesOf);

/** Siglas que aparecem em texto de resposta e não são código de erro (a rota 60 diz "o estado em JSON"). */
const PROSE_WORDS = new Set(['JSON']);
const verbs = ['get', 'post', 'put', 'patch', 'delete'];
const allContractOps = Object.entries(openapi.paths).flatMap(([path, item]) =>
  verbs.filter((v) => item[v]).map((v) => ({ key: `${v} ${path}`, op: item[v] as Json })),
);
// Rotas 47 a 58 e 62 (semana de treino) e 59, 60 e 63 a 68 (PDF e treino do aluno): o contrato sai antes dos controladores (etapa 1).
// As listas são a `pendingS3` e a `pendingS4` da matriz.
const keyOf = (k: string): string => { const [m, ...rest] = k.split(' '); return `${m!.toLowerCase()} ${rest.join(' ')}`; };
const pendingAll = [...pendingS3, ...pendingS4];
const pendingOps = new Set(pendingAll.map(keyOf));
const contractOps = allContractOps.filter((o) => !pendingOps.has(o.key));
const byKey = new Map(routes.map((r) => [r.key, r]));

describe('contract/openapi.json contra os controladores', () => {
  it('há controladores e operações', () => {
    expect(routes.length).toBeGreaterThan(20);
    expect(contractOps.length).toBe(routes.length);
  });
  it('as listas pendentes (pendingS3 e pendingS4) só têm rotas do contrato que ainda não têm controlador', () => {
    expect([...pendingOps].filter((k) => !allContractOps.some((o) => o.key === k))).toEqual([]);
    expect([...pendingOps].filter((k) => byKey.has(k)), 'rota com controlador: tire da pendingS3 e ponha na matriz').toEqual([]);
    expect(allContractOps.length - contractOps.length).toBe(pendingAll.length);
    expect(new Set(pendingAll).size, 'rota repetida nas listas pendentes').toBe(pendingAll.length);
  });
  it('toda rota de controlador está no contrato, e toda operação do contrato tem controlador', () => {
    expect(contractOps.map((o) => o.key).sort()).toEqual([...byKey.keys()].sort());
  });
  it('nenhuma rota aparece em dois controladores', () => {
    expect(byKey.size).toBe(routes.length);
  });
  it.each(contractOps)('$key: público, papel e código de sucesso batem', ({ key, op }) => {
    const r = byKey.get(key)!;
    const security = op.security as Array<Record<string, unknown>> | undefined;
    const needsToken = Boolean(security?.some((s) => 'bearerAuth' in s));
    expect(needsToken, `${key}: security do contrato contra @Public()`).toBe(!r.isPublic);
    expect([...((op['x-roles'] as string[] | undefined) ?? [])].sort(), `${key}: x-roles contra @Roles()`).toEqual(r.roles);
    if (r.roles.length) expect(needsToken, `${key}: rota com papel precisa de token`).toBe(true);
    const success = Object.keys(op.responses as Json).filter((c) => c.startsWith('2')).map(Number);
    expect(success, `${key}: uma resposta 2xx`).toEqual([r.successStatus]);
    expect(Object.keys(op.responses as Json), `${key}: 501 é provisório e não entra no contrato`).not.toContain('501');
  });
  it('os códigos de erro citados nas respostas existem em ErrorCode', () => {
    const known = new Set(Object.keys(messages));
    const used = new Set<string>();
    for (const { op } of contractOps) {
      for (const r of Object.values(op.responses as Record<string, Json>)) {
        for (const m of String(r.description).matchAll(/\b[A-Z][A-Z0-9]+(?:_[A-Z0-9]+)+\b|\b[A-Z]{4,}\b/g)) if (!PROSE_WORDS.has(m[0])) used.add(m[0]);
      }
    }
    expect([...used].filter((c) => !known.has(c))).toEqual([]);
    expect(used.has('TOKEN_INVALID')).toBe(true);
  });
});

describe('limite das rotas públicas que consomem código (L-82)', () => {
  const fakeCtx = (path: string) =>
    ({ switchToHttp: () => ({ getRequest: () => ({ path, headers: {} }) }) }) as unknown as ExecutionContext;
  const THROTTLERS = buildThrottlers({ isValid: async () => false } as unknown as SessionLookup);
  const auth = THROTTLERS.find((t) => t.name === 'auth')!;
  const ip = THROTTLERS.find((t) => t.name === 'ip')!;
  const skips = (t: typeof auth, path: string) => (t.skipIf as (c: ExecutionContext) => boolean)(fakeCtx(path));

  // As rotas 90 (HIST-ET-023) e 100 (HIST-ET-027) são públicas porque o link assinado substitui o token; elas ficam no limite comum por IP, como pedido sem token.
  const signedLinkRoutes = ['get /v1/photos/{photoId}/content', 'get /v1/me/exports/{exportId}/download'];
  // A rota 103 (HIST-ET-027) é pública de leitura: aviso de privacidade, sem equipe e sem código. Fica no limite comum por IP.
  const publicReadRoutes = ['get /v1/privacy/notice'];
  const outsideAuth = [...signedLinkRoutes, ...publicReadRoutes];
  const publicRoutes = routes.filter((r) => r.isPublic && r.controller !== 'HealthController' && !outsideAuth.includes(r.key));
  it('as rotas de link assinado e de leitura pública são públicas e não ficam no limite "auth"', () => {
    for (const k of outsideAuth) {
      expect(byKey.get(k)?.isPublic, k).toBe(true);
      const path = k.split(' ')[1]!.replace(/\{\w+\}/, '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b');
      expect(skips(auth, path), `auth em ${path}`).toBe(true);
      expect(skips(ip, path), `ip em ${path}`).toBe(false);
    }
  });
  it('as rotas públicas fora da saúde, do link assinado e da leitura pública estão todas sob /v1/auth/', () => {
    expect(publicRoutes.length).toBeGreaterThanOrEqual(5);
    for (const r of publicRoutes) expect(r.key.split(' ')[1], r.key).toMatch(/^\/v1\/auth\//);
  });
  it.each(publicRoutes.map((r) => r.key.split(' ')[1]!))('%s entra no limite "auth" e sai do limite "ip", também com maiúsculas', (path) => {
    for (const p of [path, path.toUpperCase()]) {
      expect(skips(auth, p), `auth em ${p}`).toBe(false);
      expect(skips(ip, p), `ip em ${p}`).toBe(true);
    }
  });
  it('o limite "auth" conta por rateLimitIp e vale 30 por minuto', () => {
    const req = { ip: '192.0.2.9', headers: {} };
    expect((auth.getTracker as (r: unknown, c: ExecutionContext) => string)(req, fakeCtx('/v1/auth/login'))).toBe(rateLimitIp(req));
    expect(auth.limit).toBe(30);
  });
});
