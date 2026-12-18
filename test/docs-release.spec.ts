// HIST-ET-028, critérios 10, 12 e 15: documentos de saída da versão v0.7.0.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = new URL('..', import.meta.url).pathname;
const read = (rel: string) => readFileSync(join(root, rel), 'utf8');

describe('docs/rollback.md (critério 10)', () => {
  const doc = read('docs/rollback.md');
  const sections = [...doc.matchAll(/^## (\d+)\. (.+)$/gm)].map((m) => [Number(m[1]), m[2]!] as const);

  it('tem as 11 seções, na ordem da história (a 10 veio da auditoria final; a 11, do texto de saúde cifrado)', () => {
    expect(sections.map(([n]) => n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    expect(sections.map(([, t]) => t)).toEqual([
      'Quando voltar', 'Cópia de segurança antes de qualquer descida', 'Descer o banco', 'O que NÃO volta', 'Voltar o código',
      'Conferir', 'O que dizer ao aluno', 'Aprovação do dono', 'Reaplicar apagamentos depois de restaurar um backup',
      'Restaurar uma cópia num banco novo', 'Texto de saúde cifrado: migrações 031 e 032',
    ]);
  });

  it('a seção 11 traz a ordem das migrações 031 e 032, o backfill conferido e a volta com --confirm', () => {
    const b11 = body(11);
    for (const s of ['HEALTH_TEXT_NOT_ENCRYPTED', 'prisma migrate resolve --rolled-back 202701010032_s6_health_text_drop', 'npm run cli -- health:encrypt-backfill',
      'npm run cli -- health:decrypt-rollback --confirm', '--confirm-data-loss', 'PHOTO_MASTER_KEY']) expect(b11).toContain(s);
    expect(b11.indexOf('health:encrypt-backfill')).toBeLessThan(b11.lastIndexOf('prisma migrate deploy'));
  });

  const body = (n: number) => doc.split(/^## \d+\. .+$/m)[n] ?? '';
  it('cada seção traz o comando ou a regra que a história pede', () => {
    expect(body(2)).toMatch(/pg_dump/);
    expect(body(2)).toMatch(/STORAGE_DIR/);
    expect(body(3)).toContain('node scripts/migrate-down.mjs v0.6.0 --confirm-data-loss --target-db <banco>');
    expect(body(3)).toContain('EVO_DOWN_APPROVED_BY_OWNER=1');
    for (const t of ['body_measurements', 'export_requests', 'deletion_requests']) expect(body(3)).toContain(t);
    expect(body(4)).toContain('<tenant>/exports/');
    expect(body(4)).toMatch(/storage:prune/);
    expect(body(5)).toContain('v0.6.0');
    expect(body(6)).toContain('scripts/verificar --full');
    expect(body(6)).toContain('GET /readyz');
    expect(body(7)).toMatch(/Evolução/);
    expect(body(7)).toMatch(/Privacidade/);
    expect(body(8)).toMatch(/aprovação do dono/i);
    expect(body(9)).toContain('node scripts/reapply-erasures.mjs --export-ledger apagamentos.json');
    expect(body(9)).toContain('node scripts/reapply-erasures.mjs --ledger apagamentos.json');
    expect(body(9)).toContain('--confirm');
    expect(body(9)).toMatch(/Antes de restaurar/i);
    expect(body(9)).toContain('REAPPLY_DATABASE_URL');
  });

  it('a cópia é conferida, a chave fica em cofre separado e a restauração tem ordem, conferência de foto e ensaio registrado', () => {
    expect(body(2)).toContain('pg_restore --list');
    for (const k of ['PHOTO_MASTER_KEY', 'PHOTO_MASTER_KEY_VERSION', 'PHOTO_MASTER_KEYS_OLD']) expect(body(2)).toContain(`\`${k}\``);
    expect(body(2)).toMatch(/cofre de segredos separado das cópias/);
    expect(body(2)).toMatch(/PITR\) no provedor do banco: a definir pelo dono/);
    const b10 = body(10);
    expect(b10).toContain('docker/initdb/00-roles.sql');
    expect(b10).toContain('OWNER evo_migrator');
    expect(b10).toContain('pg_restore --exit-on-error --single-transaction');
    expect(b10).toMatch(/foto de amostra/);
    // ordem: papéis, banco novo, restauração, chave, conferência, apagamentos
    const at = ['Papéis:', 'Banco novo:', 'Restaure como', 'Chave:', 'Confira:', 'Reaplique os apagamentos'].map((t) => b10.indexOf(t));
    expect(at.every((x) => x >= 0)).toBe(true);
    expect(at).toEqual([...at].sort((a, b) => a - b));
    expect(b10).toMatch(/Data: \d{4}-\d{2}-\d{2}/);
    expect(b10).toContain('resultado: ok');
    expect(b10).toContain('bancos descartáveis apagados: sim');
  });
});

describe('docs/a11y-checklist.md (critério 12)', () => {
  const doc = read('docs/a11y-checklist.md');

  it('tem a estrutura da história', () => {
    expect(doc.startsWith('# Lista de verificação de acessibilidade (v0.7.0)\n')).toBe(true);
    for (const h of ['## Verificações automáticas (prova: o teste indicado)', '## Quatro fluxos a testar com pessoa (leitor de tela e aparelho físico)', '## Problemas encontrados', '## Declaração']) {
      expect(doc).toContain(h);
    }
    expect(doc).toContain('O sistema não declara conformidade total.');
  });

  it('os 4 fluxos ficam "pendente de pessoa" nas colunas de leitor de tela', () => {
    const flows = doc.split('\n').filter((l) => /^\| [1-4]\. /.test(l));
    expect(flows).toHaveLength(4);
    for (const l of flows) {
      const cells = l.split('|').slice(1, -1).map((c) => c.trim());
      expect(cells[2], l).toBe('pendente de pessoa'); // iOS VoiceOver
      expect(['pendente de pessoa', 'não se aplica']).toContain(cells[3]); // TalkBack (o fluxo 3 é só web)
      expect(cells[2]).not.toMatch(/feito/);
    }
  });

  it('nenhuma linha está marcada "feito" sem a prova do teste citado', () => {
    for (const l of doc.split('\n').filter((x) => x.includes('feito pelo agente') && x.startsWith('| '))) {
      const cells = l.split('|').slice(1, -1).map((c) => c.trim());
      expect(cells[1], l).toMatch(/\.spec\.|script/);
    }
  });
});

describe('nenhum documento afirma acessibilidade total (critério 12)', () => {
  it('"totalmente acessível" e "conforme" sem a lista não aparecem em docs/', () => {
    const files: string[] = [];
    const walk = (d: string) => {
      for (const n of readdirSync(d)) {
        const p = join(d, n);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.md$/.test(n)) files.push(p);
      }
    };
    walk(join(root, 'docs'));
    files.push(join(root, 'README.md'));
    for (const f of files) {
      const t = readFileSync(f, 'utf8').toLowerCase();
      expect(t, f).not.toContain('totalmente acessível');
      expect(t, f).not.toMatch(/conforme (a|à|com a) (wcag|norma de acessibilidade)/);
    }
  });
});

describe('docs/incidente.md (porta de saída G-7)', () => {
  const doc = read('docs/incidente.md');
  it('traz o prazo de 3 dias úteis, a guarda de 5 anos e manda conferir no Diário Oficial', () => {
    expect(doc).toContain('3 dias úteis');
    expect(doc).toContain('5 anos');
    expect(doc).toContain('Conferir o prazo');
    expect(doc).toContain('Diário Oficial');
    expect([...doc.matchAll(/^## \d\. /gm)]).toHaveLength(8);
  });
});

describe('docs/release-v0.7.0.md (critérios 14 e 15)', () => {
  const doc = read('docs/release-v0.7.0.md');
  it('tem as seções "Não feito" e "Decisões do dono" e "produção e lojas: só com aprovação do dono"', () => {
    expect(doc).toMatch(/^## Não feito$/m);
    expect(doc).toMatch(/^## Decisões do dono$/m);
    expect(doc.toLowerCase()).toContain('produção e lojas: só com aprovação do dono');
  });
  it('"Não feito" cita leitor de tela, aparelho físico, S3, IA real, gordura desligada e revisão jurídica (critério 15)', () => {
    const naoFeito = doc.split(/^## /m).find((s) => s.startsWith('Não feito'))!;
    for (const t of ['Leitor de tela', 'Aparelho físico', 'S3', 'Chamada real de IA', 'Estimativa de gordura', 'Revisão jurídica']) expect(naoFeito).toContain(t);
  });
  it('tem a saída real dos comandos da varredura final (critério 14)', () => {
    const saida = doc.split(/^## /m).find((s) => s.startsWith('Saída dos comandos'))!;
    expect(saida).not.toContain('preenchida no fechamento');
    for (const t of ['rollback-check: ok', 'scan-secrets', 'npm audit', 'LIMPO']) expect(saida).toContain(t);
  });
});
