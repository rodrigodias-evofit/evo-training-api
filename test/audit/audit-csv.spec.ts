// HIST-ET-028, critérios 1 e 2: formato do CSV da auditoria (rota 26), leitura em lotes e células que viram fórmula.
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { CSV_BOM, CSV_COLUMNS, auditCsvLine, csvCell, csvLine, zonedDateTime } from '../../src/modules/audit/app/audit-csv.js';
import { AUDIT_EXPORT_BATCH, AuditExportRepository } from '../../src/modules/audit/infra/audit-export.repository.js';
import { baseUrl, createTestApp, uniqueIp } from '../support/app.js';
import { connect, createTestDatabase, type TestDatabase } from '../support/db.js';
import { seedFull, type TeamSeed } from '../support/seed-full.js';
import { newMailDir } from '../support/team-flows.js';

describe('células (função pura)', () => {
  it('valor que começa com =, +, -, @, tabulação ou retorno de carro ganha apóstrofo', () => {
    expect(csvCell('=1+1')).toBe("'=1+1");
    expect(csvCell('+5511')).toBe("'+5511");
    expect(csvCell('-2')).toBe("'-2");
    expect(csvCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(csvCell('\tcmd')).toBe("'\tcmd");
    expect(csvCell('\r=x')).toBe('"\'\r=x"'); // apóstrofo e, por ter retorno de carro, aspas
    expect(csvCell('a=1')).toBe('a=1'); // só o começo conta
  });
  it('aspas e ponto e vírgula saem entre aspas com aspas duplicadas; nulo vira vazio', () => {
    expect(csvCell('a;b')).toBe('"a;b"');
    expect(csvCell('diz "oi"')).toBe('"diz ""oi"""');
    expect(csvCell('linha\nnova')).toBe('"linha\nnova"');
    expect(csvCell('=HYPERLINK("x";"y")')).toBe('"\'=HYPERLINK(""x"";""y"")"');
    expect(csvCell(null)).toBe('');
    expect(csvCell(undefined)).toBe('');
  });
  it('a linha usa ; e termina em CRLF; o BOM é U+FEFF; as 8 colunas na ordem da história', () => {
    expect(csvLine(['a', null, 'b'])).toBe('a;;b\r\n');
    expect(CSV_BOM).toBe('\uFEFF');
    expect([...CSV_COLUMNS]).toEqual(['data_hora', 'ator_id', 'ator_papel', 'acao', 'aluno_id', 'tipo_objeto', 'objeto_id', 'requisicao']);
  });
  it('data_hora no fuso pedido, AAAA-MM-DD HH:mm:ss', () => {
    const d = new Date('2031-03-10T02:30:05.123Z');
    expect(zonedDateTime(d, 'America/Sao_Paulo')).toBe('2031-03-09 23:30:05');
    expect(zonedDateTime(d, 'UTC')).toBe('2031-03-10 02:30:05');
    expect(zonedDateTime(new Date('2031-03-10T03:00:00Z'), 'America/Sao_Paulo')).toBe('2031-03-10 00:00:00');
  });
  it('a linha de dados não tem lugar para meta', () => {
    const line = auditCsvLine({
      occurred_at: new Date('2031-03-10T12:00:00Z'), actor_user_id: 'u1', actor_roles: 'admin', action: 'team.update',
      subject_user_id: null, object_type: 'team', object_id: null, request_id: '-r1',
    }, 'UTC');
    expect(line).toBe("2031-03-10 12:00:00;u1;admin;team.update;;team;;'-r1\r\n");
  });
});

let td: TestDatabase;
let admin: pg.Client;
let app: INestApplication;
let A: TeamSeed;
const SENTINEL = 'meta-sentinela-csv-5c1e';

beforeAll(async () => {
  td = await createTestDatabase('auditcsv');
  admin = await connect(td.adminUrl);
  ({ teamA: A } = await seedFull(td.adminUrl));
  app = await createTestApp({ appUrl: td.appUrl, opsUrl: td.opsUrl, mailDir: newMailDir() });
});
afterAll(async () => {
  await app?.close();
  await admin?.end();
  await td?.drop();
});
afterEach(() => {
  vi.restoreAllMocks();
});

/** Baixa o CSV como bytes (para conferir o BOM) e como texto. */
async function download(token: string, qs: string) {
  const r = await fetch(`${baseUrl(app)}/v1/audit/export.csv${qs}`, { headers: { authorization: `Bearer ${token}`, 'x-forwarded-for': uniqueIp() } });
  const bytes = Buffer.from(await r.arrayBuffer());
  return { status: r.status, headers: r.headers, bytes, text: bytes.toString('utf8') };
}

describe('arquivo de 2.500 linhas (critério 1)', () => {
  // Dia 10/03/2031 no fuso da equipe (America/Sao_Paulo, UTC-3): de 03:00Z do dia 10 até 03:00Z do dia 11.
  const DAY_START = Date.parse('2031-03-10T03:00:00Z');

  beforeAll(async () => {
    await admin.query(
      `INSERT INTO audit_log (tenant_id, occurred_at, actor_kind, actor_user_id, actor_roles, action, object_type, object_id, subject_user_id, request_id, meta)
       SELECT $1, to_timestamp(($2::bigint + g * 30000) / 1000.0), 'user', $3, 'coach', 'access.health_read', 'athlete', $4, $4, 'req-' || g,
              jsonb_build_object('consents', jsonb_build_array('health'), 'reason', $5::text)
         FROM generate_series(0, 2499) AS g`,
      [A.tenantId, DAY_START, A.coachId, A.athleteId, SENTINEL],
    );
    // bordas: 1 ms antes da meia-noite local do dia 10 e a meia-noite local do dia 11 ficam fora
    for (const [at, action] of [['2031-03-10T02:59:59.999Z', 'access.health_read'], ['2031-03-11T03:00:00.000Z', 'access.health_read']] as const) {
      await admin.query(
        `INSERT INTO audit_log (tenant_id, occurred_at, actor_kind, actor_user_id, action, meta) VALUES ($1, $2, 'user', $3, $4, '{"consents":[],"reason":"x"}')`,
        [A.tenantId, at, A.coachId, action],
      );
    }
  });

  it('BOM, ; e CRLF, cabeçalho com 8 colunas e 2.500 linhas; data_hora no fuso da equipe; sem meta; 3 lotes de LIMIT 1000; memória sob controle', async () => {
    expect(AUDIT_EXPORT_BATCH).toBe(1000);
    const repo = app.get(AuditExportRepository);
    const spy = vi.spyOn(repo, 'batch');
    const rss0 = process.memoryUsage().rss;
    const r = await download(A.tokens.admin, '?from=2031-03-10&to=2031-03-10');
    const rss1 = process.memoryUsage().rss;
    expect(r.status, r.text.slice(0, 200)).toBe(200);
    expect([...r.bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const body = r.text.slice(1);
    expect(body.endsWith('\r\n')).toBe(true);
    expect(body.replace(/\r\n/g, '')).not.toContain('\n'); // todo fim de linha é CRLF
    const lines = body.split('\r\n').slice(0, -1);
    expect(lines[0]).toBe('data_hora;ator_id;ator_papel;acao;aluno_id;tipo_objeto;objeto_id;requisicao');
    const data = lines.slice(1);
    expect(data).toHaveLength(2500);
    for (const l of data) expect(l.split(';')).toHaveLength(8);
    expect(data[0]).toBe(`2031-03-10 00:00:00;${A.coachId};coach;access.health_read;${A.athleteId};athlete;${A.athleteId};req-0`);
    expect(data[2499]!.startsWith('2031-03-10 20:49:30;')).toBe(true); // 2499 × 30 s depois da meia-noite local
    expect(r.text).not.toContain(SENTINEL);
    expect(r.text).not.toContain('consents');
    // 2.500 linhas = 1000 + 1000 + 500: três leituras do repositório, cada uma com no máximo 1000
    const sizes = await Promise.all(spy.mock.results.map((x) => x.value as Promise<unknown[]>));
    expect(sizes.map((s) => s.length)).toEqual([1000, 1000, 500]);
    expect(rss1 - rss0).toBeLessThan(200 * 1024 * 1024);
  });

  it('as linhas saem em ordem de data e id, sem repetir nem pular entre lotes', async () => {
    const r = await download(A.tokens.admin, '?from=2031-03-10&to=2031-03-10');
    const reqs = r.text.slice(1).split('\r\n').slice(1, -1).map((l) => l.split(';')[7]);
    expect(reqs).toEqual(Array.from({ length: 2500 }, (_, i) => `req-${i}`));
  });
});

describe('fórmulas no arquivo (critério 2)', () => {
  it('request_id e object_type hostis saem neutralizados e entre aspas', async () => {
    const rows: Array<[string, string]> = [['=1+1', 'tipo;x'], ['+cmd', 'diz "oi"'], ['-2', '@x'], ['@SUM(A1)', 'ok']];
    for (const [i, [req, type]] of rows.entries()) {
      await admin.query(
        `INSERT INTO audit_log (tenant_id, occurred_at, actor_kind, action, object_type, request_id, meta) VALUES ($1, $2, 'system', 'team.update', $3, $4, '{"fields":[]}')`,
        [A.tenantId, new Date(Date.parse('2031-05-02T15:00:00Z') + i * 1000), type, req],
      );
    }
    const r = await download(A.tokens.admin, '?from=2031-05-02&to=2031-05-02');
    expect(r.status).toBe(200);
    const lines = r.text.slice(1).split('\r\n').slice(1, -1);
    expect(lines).toHaveLength(4);
    expect(lines[0]!.endsWith(`;team.update;;"tipo;x";;'=1+1`)).toBe(true);
    expect(lines[1]!.endsWith(`;team.update;;"diz ""oi""";;'+cmd`)).toBe(true);
    expect(lines[2]!.endsWith(`;team.update;;'@x;;'-2`)).toBe(true);
    expect(lines[3]!.endsWith(`;team.update;;ok;;'@SUM(A1)`)).toBe(true);
    for (const l of lines) for (const cell of l.split(';')) expect(cell).not.toMatch(/^[=+\-@]/);
  });

  it('um id de pedido com retorno de carro não quebra a linha', async () => {
    const id = randomUUID();
    await admin.query(
      `INSERT INTO audit_log (tenant_id, occurred_at, actor_kind, action, object_id, request_id, meta) VALUES ($1, '2031-06-01T15:00:00Z', 'system', 'team.update', $2, $3, '{"fields":[]}')`,
      [A.tenantId, id, '\r\n=2'],
    );
    const r = await download(A.tokens.admin, '?from=2031-06-01&to=2031-06-01');
    expect(r.text.slice(1)).toContain(`;${id};"'\r\n=2"\r\n`);
  });
});

describe('nome do arquivo no Content-Disposition (auditoria final, v0.7.0)', () => {
  it('aspas e CRLF no from: 400 antes de qualquer cabeçalho do arquivo; nada do valor vai para a resposta', async () => {
    for (const from of ['2031-03-10"', '2031-03-10\r\nX-Injetado: 1', '2031-03-10";x="']) {
      const r = await download(A.tokens.admin, `?from=${encodeURIComponent(from)}&to=2031-03-10`);
      expect(r.status, from).toBe(400);
      expect(r.headers.get('content-disposition')).toBeNull();
      expect(r.headers.get('x-injetado')).toBeNull();
      expect(r.text).not.toContain('X-Injetado');
    }
  });

  it('nome fora da regra fixa (aspas) não vira cabeçalho: 500 sem Content-Disposition e sem o nome', async () => {
    const { AuditExportService } = await import('../../src/modules/audit/app/audit-export.service.js');
    const real = AuditExportService.prototype.prepare;
    vi.spyOn(AuditExportService.prototype, 'prepare').mockImplementation(async function (this: InstanceType<typeof AuditExportService>, q) {
      const plan = await real.call(this, q);
      return { ...plan, filename: 'auditoria-"injetado".csv' };
    });
    const r = await download(A.tokens.admin, '?from=2031-03-10&to=2031-03-10');
    expect(r.status).toBe(500);
    expect(r.headers.get('content-disposition')).toBeNull();
    expect(r.text).not.toContain('injetado');
  });

  it('a regra é a mesma do PDF: o nome do CSV e o do PDF passam; aspas, barra, espaço, CR e LF não', async () => {
    const { ATTACHMENT_NAME, attachmentDisposition } = await import('../../src/platform/http/attachment.js');
    const { PDF_FILE_HEADERS } = await import('../../src/modules/pdf/index.js');
    expect(attachmentDisposition('auditoria-2031-03-10-2031-03-10.csv')).toBe('attachment; filename="auditoria-2031-03-10-2031-03-10.csv"');
    expect(PDF_FILE_HEADERS.disposition('Aluno_Exemplo_Sem_3.pdf')).toBe('attachment; filename="Aluno_Exemplo_Sem_3.pdf"');
    for (const bad of ['a".csv', 'a/b.csv', 'a b.csv', 'a\r\nX: 1.csv', 'a\n.pdf', 'a.exe', '']) {
      expect(ATTACHMENT_NAME.test(bad), JSON.stringify(bad)).toBe(false);
      expect(() => PDF_FILE_HEADERS.disposition(bad)).toThrow('ATTACHMENT_NAME_INVALID');
    }
  });
});
