// Auditoria final: SECURITY.md (canal de relato, prazo, o que não fazer) e docs/papeis-e-saida.md (papéis, desativação, último
// administrador, acessos externos). Os testes citados no documento precisam existir com o mesmo título.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = new URL('..', import.meta.url).pathname;
const read = (rel: string) => readFileSync(join(root, rel), 'utf8');
const sections = (doc: string) => [...doc.matchAll(/^## (.+)$/gm)].map((m) => m[1]!);
const section = (doc: string, title: string) => doc.split(/^## /m).find((s) => s.startsWith(title)) ?? '';

describe('SECURITY.md', () => {
  const doc = read('SECURITY.md');

  it('tem canal de relato, prazo de resposta e o que não fazer', () => {
    expect(sections(doc)).toEqual(['Como relatar', 'Prazo de resposta', 'O que não fazer', 'Versões cobertas', 'Proteção a quem relata de boa-fé', 'Desenvolvimento seguro']);
  });

  it('o canal é o encarregado pelas variáveis do ambiente, sem e-mail fixo; o contato final fica com o dono', () => {
    const canal = section(doc, 'Como relatar');
    expect(canal).toContain('{PRIVACY_CONTACT_NAME}, {PRIVACY_CONTACT_EMAIL}');
    expect(canal).toMatch(/a definir pelo dono/);
    expect(canal).toMatch(/Não abra issue pública/);
    expect(doc).not.toMatch(/[^\s@{]+@[^\s@]+\.[a-z]{2,}/i);
    expect(doc).not.toMatch(/https?:\/\//);
  });

  it('o prazo é proposto e a confirmar pelo dono, e o dado pessoal segue o procedimento de incidente', () => {
    const prazo = section(doc, 'Prazo de resposta');
    expect(prazo).toMatch(/a confirmar pelo dono/);
    expect(prazo).toMatch(/\d+ dias úteis/);
    expect(prazo).toContain('docs/incidente.md');
  });

  it('proíbe testar em produção e acessar dado de terceiros', () => {
    const nao = section(doc, 'O que não fazer');
    expect(nao).toMatch(/Não teste em produção/);
    expect(nao).toMatch(/Não acesse, copie, altere nem apague dado de outra pessoa/);
  });
});

describe('docs/papeis-e-saida.md', () => {
  const doc = read('docs/papeis-e-saida.md');

  it('tem papéis, desativação, último administrador e o que fica com o dono', () => {
    expect(sections(doc)).toEqual(['1. Papéis do produto', '2. Desativar um usuário (rota 18)', '3. Tirar o último administrador', '4. Fora do produto: pendente do dono']);
    for (const p of ['**Administrador**', '**Treinador**', '**Aluno**']) expect(section(doc, '1.')).toContain(p);
  });

  it('a desativação revoga as sessões e grava user.disable, como o código faz', () => {
    const svc = read('src/modules/identity/app/team-users.service.ts');
    expect(svc).toContain("if (status === 'disabled') await this.sessions.revokeAll(target.id, 'disabled');");
    expect(svc).toContain("await this.audit.record('user.disable'");
    expect(svc).toContain("throw new AppError('LAST_ADMIN', 409)");
    const s2 = section(doc, '2.');
    expect(s2).toMatch(/revoga todas as sessões abertas/);
    expect(s2).toContain('user.disable');
    expect(s2).toMatch(/não revoga os convites/);
    expect(section(doc, '3.')).toContain('LAST_ADMIN');
    expect(section(doc, '3.')).toContain('team:invite-admin');
  });

  it('cada teste citado existe com o título citado', () => {
    const cited = [...section(doc, '2.').matchAll(/`(test\/[^`]+\.spec\.ts)`, "([^"]+)"(?: e "([^"]+)")?/g)];
    expect(cited.length).toBeGreaterThanOrEqual(3);
    for (const [, file, ...titles] of cited) {
      const src = read(file!);
      for (const t of titles.filter(Boolean)) expect(src, `${file}: ${t}`).toContain(`'${t}'`);
    }
    expect(read('test/media/photo-link.spec.ts')).toContain("UPDATE users SET status = 'disabled'");
  });

  it('os acessos externos ficam a definir pelo dono', () => {
    const s4 = section(doc, '4.');
    expect(s4).toMatch(/a definir pelo dono/);
    for (const t of ['GitHub', 'servidor', 'provedor de IA', 'armazenamento']) expect(s4).toContain(t);
  });
});
