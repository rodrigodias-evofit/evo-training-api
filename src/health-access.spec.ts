// Auditoria final (RLS isola só por equipe; D-9): quem separa um aluno do outro dentro da equipe é o AccessGate. Este teste lê o código
// e reprova método de tabela de saúde (lesão, alerta de dor, medida, foto, refeição e análise) que receba o aluno sem a concessão
// do gate. A exceção precisa estar em NO_GRANT, e cada chamada dela precisa ter uma origem aceita: concessão do gate, o próprio aluno
// (`actor.userId`), o gate rodado antes na mesma função, ou um trabalho do sistema (revogação ou privacidade do próprio titular).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { tableRegistry } from './platform/db/table-registry.js';

const ROOT = new URL('..', import.meta.url).pathname;
/** Tabelas de saúde do registro, menos `consents` (é o dado do próprio gate, lido só pelo módulo access). */
const HEALTH_TABLES = tableRegistry.filter((t) => t.health && t.name !== 'consents').map((t) => t.name);
/** A tabela `photos` só é lida por `PhotoRepository`, e este só por `PhotoService` (no-photo-bypass.spec). O serviço é a interface fechada da foto. */
const HEALTH_INTERFACES = ['src/modules/media/app/photo.service.ts'];
const SYSTEM_FILE = /(?:consent-revoked\.handler|privacy\.participant)\.ts$/;

/**
 * Métodos que recebem o aluno sem AccessGrant. Chave `arquivo#método`. Cada entrada diz por que não usa a concessão.
 * Nova entrada exige revisão: as chamadas dela continuam conferidas abaixo.
 */
const NO_GRANT: Record<string, string> = {
  'src/modules/athletes/infra/injury.repository.ts#eraseForAthlete': 'apagar ao revogar (a) com eraseData: tratador do sistema',
  'src/modules/athletes/app/privacy.participant.ts#export': 'exportação do próprio titular',
  'src/modules/athletes/app/privacy.participant.ts#erase': 'apagamento da conta do próprio titular',
  'src/modules/body/infra/measurement.repository.ts#upsert': 'escrita do próprio aluno pela sincronização (assertOwnConsent antes)',
  'src/modules/body/infra/measurement.repository.ts#remove': 'o aluno apaga a própria medida',
  'src/modules/body/infra/measurement.repository.ts#removeAll': 'apagar ao revogar (f) com eraseData: tratador do sistema',
  'src/modules/body/app/privacy.participant.ts#export': 'exportação do próprio titular',
  'src/modules/body/app/privacy.participant.ts#erase': 'apagamento da conta do próprio titular',
  'src/modules/media/infra/photo.repository.ts#insertPending': 'só PhotoService chama; o dono da foto é o aluno que envia',
  'src/modules/media/infra/photo.repository.ts#isOwnedActive': 'só PhotoService chama; confere se a foto é do próprio aluno',
  'src/modules/media/infra/photo.repository.ts#isOwnedLive': 'só PhotoService chama; confere se a foto é do próprio aluno',
  'src/modules/media/infra/photo.repository.ts#idsFor': 'só PhotoService chama; revogação e apagamento',
  'src/modules/media/infra/photo.repository.ts#lockAndCountLive': 'só PhotoService chama; conta as fotos do próprio aluno que envia (teto por finalidade), sem ler conteúdo',
  'src/modules/media/infra/photo.repository.ts#listMeta': 'só PhotoService chama; quem chama o serviço já passou pelo gate',
  'src/modules/media/app/photo.service.ts#readForOwnExport': 'exportação do próprio titular (confere a exportação em andamento)',
  'src/modules/media/app/photo.service.ts#isOwnedActiveMealPhoto': 'o aluno usa a própria foto na refeição',
  'src/modules/media/app/photo.service.ts#listIdsForAthlete': 'revogação e apagamento: tratador do sistema',
  'src/modules/media/app/photo.service.ts#listMeta': 'álbum: concessão do gate ou o próprio aluno',
  'src/modules/nutrition/infra/meal.repository.ts#upsert': 'escrita do próprio aluno pela sincronização (assertOwnConsent antes)',
  'src/modules/nutrition/infra/meal.repository.ts#tombstone': 'o aluno apaga a própria refeição',
  'src/modules/nutrition/infra/meal.repository.ts#tombstoneAll': 'apagar ao revogar (f): tratador do sistema',
  'src/modules/nutrition/infra/analysis.repository.ts#lockOwnMeal': 'o aluno pede ou confirma a análise da própria refeição',
  'src/modules/nutrition/infra/analysis.repository.ts#confirmMeal': 'o aluno confirma a análise da própria refeição',
  'src/modules/nutrition/infra/analysis.repository.ts#discardOpenForAthlete': 'revogação de (b): tratador do sistema',
  'src/modules/nutrition/infra/analysis.repository.ts#pendingRequestsOfAthlete': 'revogação de (b): tratador do sistema',
  'src/modules/nutrition/infra/analysis.repository.ts#deleteForAthlete': 'revogação de (b): tratador do sistema',
  'src/modules/nutrition/app/privacy.participant.ts#export': 'exportação do próprio titular',
  'src/modules/nutrition/app/privacy.participant.ts#erase': 'apagamento da conta do próprio titular',
  'src/modules/training/infra/training.repository.ts#upsertAlert': 'escrita do próprio aluno pela sincronização (assertOwnConsent antes)',
  'src/modules/training/infra/training.repository.ts#deleteAlertsOf': 'apagar ao revogar (a) com eraseData: tratador do sistema',
  'src/modules/training/infra/training.repository.ts#listUnseenAlerts': 'fila de dor: só alunos que passaram no gate na mesma função',
  'src/modules/training/app/privacy.participant.ts#export': 'exportação do próprio titular',
  'src/modules/training/app/privacy.participant.ts#erase': 'apagamento da conta do próprio titular',
};

function* walk(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) { if (name !== 'generated') yield* walk(p); } else if (/\.ts$/.test(name) && !/\.spec(-d)?\.ts$/.test(name)) yield p;
  }
}

export interface HealthMethod { id: string; file: string; cls: string; name: string; hasGrant: boolean; takesAthlete: boolean }
export interface CallSite { target: string; file: string; line: number; args: string; enclosing: string; enclosingId: string }

const sqlOn = (tables: string[]) => new RegExp(String.raw`\b(?:FROM|JOIN|INTO|UPDATE)\s+(?:${tables.join('|')})\b`, 'i');

/** Lê os arquivos e devolve os métodos de saúde e as chamadas a eles. `files` permite testar a própria regra com código inventado. */
export function scan(files: { rel: string; src: string }[]) {
  const touches = sqlOn(HEALTH_TABLES);
  const methods: HealthMethod[] = [];
  const parsed = files.map((f) => ({ ...f, sf: ts.createSourceFile(f.rel, f.src, ts.ScriptTarget.Latest, true) }));
  for (const { rel, sf } of parsed) {
    const localTypes = new Map<string, string>();
    sf.forEachChild((n) => {
      if ((ts.isInterfaceDeclaration(n) || ts.isTypeAliasDeclaration(n)) && n.name) localTypes.set(n.name.text, n.getText(sf));
    });
    const iface = HEALTH_INTERFACES.includes(rel);
    sf.forEachChild((n) => {
      if (!ts.isClassDeclaration(n) || !n.name) return;
      for (const m of n.members) {
        if (!ts.isMethodDeclaration(m) || !m.body || !ts.isIdentifier(m.name)) continue;
        if (m.modifiers?.some((x) => x.kind === ts.SyntaxKind.PrivateKeyword)) continue;
        if (!iface && !touches.test(m.body.getText(sf))) continue;
        const takesAthlete = m.parameters.some((p) => {
          const t = p.type?.getText(sf) ?? '';
          return /athlete/i.test(p.name.getText(sf)) || /athlete/i.test(t) || /athlete/i.test(localTypes.get(t) ?? '');
        });
        const hasGrant = m.parameters[0]?.type?.getText(sf) === 'AccessGrant';
        methods.push({ id: `${rel}#${m.name.text}`, file: rel, cls: n.name.text, name: m.name.text, hasGrant, takesAthlete });
      }
    });
  }
  // Chamadas `this.<campo>.<método>(...)`, com o tipo do campo vindo do construtor (injeção do Nest).
  const byClass = new Map<string, HealthMethod[]>();
  for (const m of methods) byClass.set(m.cls, [...(byClass.get(m.cls) ?? []), m]);
  const calls: CallSite[] = [];
  for (const { rel, sf } of parsed) {
    sf.forEachChild((n) => {
      if (!ts.isClassDeclaration(n)) return;
      const fields = new Map<string, string>();
      for (const mem of n.members) {
        if (!ts.isConstructorDeclaration(mem)) continue;
        for (const p of mem.parameters) if (p.type && ts.isIdentifier(p.name)) fields.set(p.name.text, p.type.getText(sf));
      }
      for (const mem of n.members) {
        if (!(ts.isMethodDeclaration(mem) || ts.isPropertyDeclaration(mem)) || !ts.isIdentifier(mem.name)) continue;
        const enclosing = mem.getText(sf);
        const enclosingId = `${rel}#${mem.name.text}`;
        const visit = (x: ts.Node): void => {
          if (ts.isCallExpression(x) && ts.isPropertyAccessExpression(x.expression)) {
            const called = x.expression.name.text;
            const recv = x.expression.expression;
            if (ts.isPropertyAccessExpression(recv) && recv.expression.kind === ts.SyntaxKind.ThisKeyword) {
              const cls = fields.get(recv.name.text);
              const target = cls ? byClass.get(cls)?.find((m) => m.name === called) : undefined;
              if (target) {
                calls.push({
                  target: target.id, file: rel, line: sf.getLineAndCharacterOfPosition(x.getStart(sf)).line + 1,
                  args: x.arguments.map((a) => a.getText(sf)).join(', '), enclosing, enclosingId,
                });
              }
            }
          }
          ts.forEachChild(x, visit);
        };
        visit(mem);
      }
    });
  }
  return { methods, calls };
}

/** Problemas da regra. `noGrant` é a lista de exceções aceitas. */
export function problems(found: ReturnType<typeof scan>, noGrant: Record<string, string>): string[] {
  const out: string[] = [];
  const byId = new Map(found.methods.map((m) => [m.id, m]));
  for (const m of found.methods) {
    if (m.takesAthlete && !m.hasGrant && !(m.id in noGrant)) out.push(`recebe o aluno sem AccessGrant: ${m.id}`);
  }
  for (const id of Object.keys(noGrant)) {
    const m = byId.get(id);
    if (!m || !m.takesAthlete || m.hasGrant) out.push(`exceção velha em NO_GRANT (o método não existe ou não precisa mais dela): ${id}`);
  }
  for (const c of found.calls) {
    const m = byId.get(c.target)!;
    if (!(c.target in noGrant) || !m.takesAthlete) continue;
    const ok =
      /\bgrant\b/.test(c.args) || // concessão do gate
      /\bactor\.userId\b/.test(c.args) || // o próprio aluno (o gate concede `self`)
      (/\.forAthlete\(/.test(c.enclosing) && c.enclosing.indexOf('.forAthlete(') < c.enclosing.indexOf(`.${m.name}(`)) || // gate antes, na mesma função
      (/\bathleteId: actor\.userId\b/.test(c.enclosing) && /\bassertOwnConsent\(/.test(c.enclosing)) || // escrita do próprio aluno, autorização conferida
      (SYSTEM_FILE.test(c.file) && /\b(?:e\.athleteId|athleteId)\b/.test(c.args)) || // revogação ou privacidade do próprio titular
      (c.enclosingId in noGrant && byId.get(c.enclosingId)?.cls === 'PhotoService'); // PhotoService repassa ao repositório; as chamadas do serviço são conferidas
    if (!ok) out.push(`chamada sem AccessGate: ${c.file}:${c.line} -> ${c.target}(${c.args})`);
  }
  return out;
}

const repoFiles = () => [...walk(join(ROOT, 'src'))].map((p) => ({ rel: relative(ROOT, p), src: readFileSync(p, 'utf8') }));

describe('tabela de saúde só com AccessGate (lesão, alerta de dor, medida, foto, refeição)', () => {
  const found = scan(repoFiles());

  it('cobre os repositórios de lesão, alerta de dor, medida, foto e refeição', () => {
    const files = new Set(found.methods.map((m) => m.file));
    for (const f of [
      'src/modules/athletes/infra/injury.repository.ts',
      'src/modules/training/infra/training.repository.ts',
      'src/modules/body/infra/measurement.repository.ts',
      'src/modules/media/infra/photo.repository.ts',
      'src/modules/media/app/photo.service.ts',
      'src/modules/nutrition/infra/meal.repository.ts',
      'src/modules/nutrition/infra/analysis.repository.ts',
    ]) expect(files, f).toContain(f);
    expect(HEALTH_TABLES.sort()).toEqual(['body_measurements', 'injuries', 'meal_analyses', 'meals', 'pain_alerts', 'photos']);
    expect(found.calls.length).toBeGreaterThan(20);
  });

  it('nenhum método recebe o aluno sem AccessGrant fora das exceções, e cada chamada de exceção tem origem aceita', () => {
    expect(problems(found, NO_GRANT)).toEqual([]);
  });

  it('a regra reprova repositório novo que aceita o aluno sem o gate, e a chamada vinda de serviço sem gate (prova do próprio teste)', () => {
    const repo = `
      export interface PainWrite { athleteId: string; note: string }
      export class PainRepo {
        constructor(private readonly db: Db) {}
        list(grant: AccessGrant) { return this.db.q\`SELECT * FROM pain_alerts WHERE athlete_id = \${grant.athleteId}\`; }
        byAthlete(athleteId: string) { return this.db.q\`SELECT * FROM pain_alerts WHERE athlete_id = \${athleteId}\`; }
        write(w: PainWrite) { return this.db.q\`INSERT INTO pain_alerts VALUES (\${w.athleteId})\`; }
        eraseOf(athleteId: string) { return this.db.q\`DELETE FROM pain_alerts WHERE athlete_id = \${athleteId}\`; }
      }`;
    const service = `
      export class Leitor {
        constructor(private readonly repo: PainRepo, private readonly gate: AccessGate) {}
        async ver(actor: Actor, athleteId: string) { return this.repo.eraseOf(athleteId); }
        async meu(actor: Actor) { return this.repo.eraseOf(actor.userId); }
        async comGate(actor: Actor, athleteId: string) { const grant = await this.gate.forAthlete(actor, athleteId, {}, 'x'); return this.repo.eraseOf(grant.athleteId); }
      }`;
    const f = scan([{ rel: 'src/modules/x/infra/pain.repository.ts', src: repo }, { rel: 'src/modules/x/app/leitor.ts', src: service }]);
    expect(problems(f, { 'src/modules/x/infra/pain.repository.ts#eraseOf': 'teste' })).toEqual([
      'recebe o aluno sem AccessGrant: src/modules/x/infra/pain.repository.ts#byAthlete',
      'recebe o aluno sem AccessGrant: src/modules/x/infra/pain.repository.ts#write',
      'chamada sem AccessGate: src/modules/x/app/leitor.ts:4 -> src/modules/x/infra/pain.repository.ts#eraseOf(athleteId)',
    ]);
    expect(problems(f, { 'src/modules/x/infra/pain.repository.ts#eraseOf': 'teste', 'src/modules/x/infra/pain.repository.ts#sumiu': 'velha' })).toContain(
      'exceção velha em NO_GRANT (o método não existe ou não precisa mais dela): src/modules/x/infra/pain.repository.ts#sumiu',
    );
  });
});
