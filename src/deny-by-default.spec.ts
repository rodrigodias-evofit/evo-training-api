// Negar por padrão (auditoria final): toda rota HTTP declara quem entra. O AuthGuard deixa passar qualquer usuário logado
// quando a rota não tem `@Roles`; por isso a marca não pode faltar. A varredura lê os metadados do Nest a partir do AppModule,
// sem banco: rota nova sem `@Roles(...)` nem `@Public()` reprova aqui.
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants.js';
import { Controller, Get, RequestMethod } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { AppModule } from './app.module.js';
import { Public, PUBLIC_KEY, Roles, ROLES_KEY } from './platform/http/decorators.js';

type Ctor = new (...a: never[]) => unknown;
interface RouteMark { key: string; roles: string[] | undefined; isPublic: boolean }

/** Junta os controladores de um módulo e de tudo o que ele importa (módulo comum, dinâmico ou forwardRef). */
function controllersOf(root: unknown): Set<Ctor> {
  const seen = new Set<unknown>();
  const out = new Set<Ctor>();
  const visit = (m: unknown): void => {
    if (!m || seen.has(m)) return;
    seen.add(m);
    if (typeof m === 'object' && m !== null) {
      const o = m as { forwardRef?: () => unknown; module?: unknown; controllers?: Ctor[]; imports?: unknown[] };
      if (typeof o.forwardRef === 'function') return visit(o.forwardRef());
      for (const c of o.controllers ?? []) out.add(c);
      for (const i of o.imports ?? []) visit(i);
      return visit(o.module);
    }
    for (const c of (Reflect.getMetadata('controllers', m as object) as Ctor[] | undefined) ?? []) out.add(c);
    for (const i of (Reflect.getMetadata('imports', m as object) as unknown[] | undefined) ?? []) visit(i);
  };
  visit(root);
  return out;
}

function routesOf(controllers: Iterable<Ctor>): RouteMark[] {
  const found: RouteMark[] = [];
  for (const C of controllers) {
    const base = Reflect.getMetadata(PATH_METADATA, C) as string | string[] | undefined;
    const prefix = (Array.isArray(base) ? base[0] : base) ?? '';
    const classRoles = Reflect.getMetadata(ROLES_KEY, C) as string[] | undefined;
    const classPublic = Reflect.getMetadata(PUBLIC_KEY, C) === true;
    for (const name of Object.getOwnPropertyNames(C.prototype)) {
      const handler = Object.getOwnPropertyDescriptor(C.prototype, name)?.value as unknown;
      if (typeof handler !== 'function' || name === 'constructor') continue;
      const method = Reflect.getMetadata(METHOD_METADATA, handler) as number | undefined;
      if (method === undefined) continue;
      const sub = Reflect.getMetadata(PATH_METADATA, handler) as string;
      const path = `/${[prefix, sub === '/' ? '' : sub].map((p) => p.replace(/^\/|\/$/g, '')).filter(Boolean).join('/')}`;
      // Mesma precedência do AuthGuard (getAllAndOverride): a marca do método vale mais que a da classe.
      const roles = (Reflect.getMetadata(ROLES_KEY, handler) as string[] | undefined) ?? classRoles;
      const isPublic = (Reflect.getMetadata(PUBLIC_KEY, handler) as boolean | undefined) ?? classPublic;
      found.push({ key: `${RequestMethod[method]} ${path} (${C.name}.${name})`, roles, isPublic: isPublic === true });
    }
  }
  return found;
}

const problems = (routes: RouteMark[]) => [
  ...routes.filter((r) => !r.isPublic && !(r.roles && r.roles.length > 0)).map((r) => `rota sem @Roles nem @Public: ${r.key}`),
  ...routes.filter((r) => r.isPublic && r.roles && r.roles.length > 0).map((r) => `rota com @Public e @Roles ao mesmo tempo: ${r.key}`),
];

describe('negar por padrão: toda rota declara quem entra', () => {
  it('toda rota do AppModule tem @Roles(...) não vazio ou @Public()', () => {
    const routes = routesOf(controllersOf(AppModule));
    expect(routes.length).toBeGreaterThan(80);
    expect(problems(routes)).toEqual([]);
  });

  it('a varredura acusa rota sem marca e aceita as duas marcas (prova do próprio teste)', () => {
    @Controller('v1/sonda-sem-marca')
    class SemMarca {
      @Get() livre() {}
      @Roles('coach') @Get('treinador') treinador() {}
      @Public() @Get('publica') publica() {}
      @Roles() @Get('vazia') vazia() {}
    }
    const out = problems(routesOf([SemMarca as unknown as Ctor]));
    expect(out).toEqual([
      'rota sem @Roles nem @Public: GET /v1/sonda-sem-marca (SemMarca.livre)',
      'rota sem @Roles nem @Public: GET /v1/sonda-sem-marca/vazia (SemMarca.vazia)',
    ]);
  });
});
