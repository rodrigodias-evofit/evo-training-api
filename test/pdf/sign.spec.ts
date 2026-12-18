import { createHash, createHmac } from 'node:crypto';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { sign } from '../../src/modules/pdf/infra/sign.js';

// A assinatura tem de ser a que o serviço de PDF confere (evo_pdf/auth.py: HMAC-SHA-256 de "<segundos>.<SHA-256 do corpo>", formato v1=<hex>).
// Os vetores abaixo foram gerados pela função `sign` do próprio serviço (Python), e não por este código.
const SECRET = Buffer.from('segredo-de-teste-com-32-bytes-ok!');
const VECTORS: Array<{ ts: number; body: string; sha: string; sig: string }> = [
  { ts: 1767225600, body: '{"schema_version":1,"request_id":"req-1"}', sha: 'e3b8591cd2c0dca2721ab57be4de32f5121c6abd87dfcdbca522b13eb1db2934', sig: 'v1=482dd2ad84bb2462ec800772507cb77c0884896c35a3b54e720a6bfaed9f6975' },
  { ts: 1767225600, body: '', sha: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', sig: 'v1=22a21335c2f7a36bc8e277c8937ee8fee3256df4e6113718a75153aee4d68f91' },
  { ts: 1893456000, body: '{"nome":"José da Conceição","emoji":"ação"}', sha: 'b3078f3818307ea93c86d9e1f12889908c4463e92da32637e4676a75205f9e15', sig: 'v1=d7fd3abc27efbd1fda3ad55396586befa342df12afc7570facb21acf5c995b6a' },
  { ts: 0, body: 'x', sha: '2d711642b726b04401627ca9fbac32f5c8530fb1903cc4db02258717921a4881', sig: 'v1=0660ef5576f776c6f4cd2a38bd92161500e8ce36dd87349a3ead4d01b793067c' },
];

describe('sign() produz os vetores fixos do serviço de PDF', () => {
  it.each(VECTORS)('ts $ts, corpo de $sha', ({ ts, body, sha, sig }) => {
    expect(createHash('sha256').update(Buffer.from(body)).digest('hex')).toBe(sha);
    expect(sign(SECRET, ts, Buffer.from(body))).toBe(sig);
  });
  it('a fórmula é v1=HMAC(segredo, ts + "." + sha256(corpo)), escrita à parte', () => {
    const body = Buffer.from('{"a":1}');
    const expected = 'v1=' + createHmac('sha256', SECRET).update(`1767225600.${createHash('sha256').update(body).digest('hex')}`).digest('hex');
    expect(sign(SECRET, 1767225600, body)).toBe(expected);
    expect(sign(SECRET, 1767225600, body)).toMatch(/^v1=[0-9a-f]{64}$/);
  });
  it('muda com o segredo, com a hora e com um byte do corpo; o corpo reserializado com espaço assina diferente', () => {
    const body = Buffer.from('{"a":1}');
    const base = sign(SECRET, 100, body);
    expect(sign(Buffer.from('outro-segredo-com-32-bytes-no-minimo'), 100, body)).not.toBe(base);
    expect(sign(SECRET, 101, body)).not.toBe(base);
    expect(sign(SECRET, 100, Buffer.from('{"a":2}'))).not.toBe(base);
    expect(sign(SECRET, 100, Buffer.from('{"a": 1}'))).not.toBe(base);
  });
});

// Confere contra o código Python do serviço quando o repositório irmão e o python3 existem (senão, o teste é pulado e o relatório diz).
const sibling = ['evo-training-pdf', 'evo-training-pdf-w016'].map((n) => new URL(`../../../${n}/src/evo_pdf/auth.py`, import.meta.url)).find((u) => existsSync(u));
const py = spawnSync('python3', ['-I', '-c', 'print(1)'], { encoding: 'utf8' });
describe('contra o código do serviço de PDF', () => {
  it.skipIf(!sibling || py.status !== 0)('a função sign_digest do serviço (Python), a mesma que verify usa, devolve o mesmo valor, para corpo com acento', () => {
    // `from __future__ import annotations` deixa o arquivo do serviço rodar em Python anterior ao 3.10; o resto do arquivo não muda.
    const code = [
      'import hashlib, sys',
      'p = sys.argv[1]',
      "ns = {}",
      "exec(compile('from __future__ import annotations\\n' + open(p).read(), p, 'exec'), ns)",
      "print(ns['sign_digest'](sys.argv[2].encode(), int(sys.argv[3]), hashlib.sha256(sys.argv[4].encode()).hexdigest()))",
    ].join('\n');
    for (const v of VECTORS) {
      const r = spawnSync('python3', ['-I', '-c', code, sibling!.pathname, SECRET.toString(), String(v.ts), v.body], { encoding: 'utf8' });
      expect(r.status, r.stderr).toBe(0);
      expect(r.stdout.trim()).toBe(sign(SECRET, v.ts, Buffer.from(v.body)));
    }
  });
});
