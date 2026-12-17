import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LocalDiskStore, S3Store, StorageNotFound, assertKey, pdfKey, type ObjectStore } from '../../src/platform/storage/index.js';
import { als, OpenTxDuringExternalCall } from '../../src/platform/tenancy/index.js';

// Suíte única de contrato do ObjectStore (HIST-ET-017, critério 15). Roda contra LocalDiskStore sempre
// e contra S3Store só quando S3_TEST_ENDPOINT existe (S3_TEST_BUCKET, S3_TEST_ACCESS_KEY_ID e S3_TEST_SECRET_ACCESS_KEY completam). Sem ele, a parte do S3 é pulada.

const deps = { nodeEnv: 'test' };
const s3Endpoint = process.env.S3_TEST_ENDPOINT;
let dir = '';
beforeAll(async () => { dir = await mkdtemp(join(tmpdir(), 'evo-storage-')); });
afterAll(async () => { await rm(dir, { recursive: true, force: true }); });

const factories: Array<[string, () => ObjectStore, boolean]> = [
  ['LocalDiskStore', () => new LocalDiskStore(join(dir, randomUUID()), deps), true],
  [
    'S3Store (S3_TEST_ENDPOINT)',
    () => new S3Store({ endpoint: s3Endpoint, bucket: process.env.S3_TEST_BUCKET ?? 'evo-test', region: 'us-east-1', accessKeyId: process.env.S3_TEST_ACCESS_KEY_ID ?? 'teste', secretAccessKey: process.env.S3_TEST_SECRET_ACCESS_KEY ?? 'teste' }, deps),
    Boolean(s3Endpoint),
  ],
];

const keyOf = () => pdfKey(randomUUID(), randomUUID());
const inTx = <T>(fn: () => Promise<T>): Promise<T> => als.run({ requestId: 'r', inTx: true }, fn);

describe.each(factories)('contrato do ObjectStore: %s', (_name, make, enabled) => {
  const t = enabled ? it : it.skip;
  t('put e get devolvem os mesmos bytes; exists vira verdadeiro', async () => {
    const s = make();
    const key = keyOf();
    const bytes = Buffer.from([0x25, 0x50, 0x44, 0x46, 0, 255, 128, 10, 13]);
    expect(await s.exists(key)).toBe(false);
    await s.put(key, bytes, { contentType: 'application/pdf' });
    expect(await s.exists(key)).toBe(true);
    expect((await s.get(key)).equals(bytes)).toBe(true);
  });
  t('put sobre a mesma chave troca o conteúdo por inteiro', async () => {
    const s = make();
    const key = keyOf();
    await s.put(key, Buffer.from('um conteúdo longo'), { contentType: 'application/pdf' });
    await s.put(key, Buffer.from('curto'), { contentType: 'application/pdf' });
    expect((await s.get(key)).toString()).toBe('curto');
  });
  t('get de chave ausente lança StorageNotFound', async () => {
    await expect(make().get(keyOf())).rejects.toBeInstanceOf(StorageNotFound);
  });
  t('delete é idempotente: apaga, e apagar de novo ou apagar o que nunca existiu não é erro', async () => {
    const s = make();
    const key = keyOf();
    await s.put(key, Buffer.from('x'), { contentType: 'application/pdf' });
    await s.delete(key);
    await s.delete(key);
    await s.delete(keyOf());
    expect(await s.exists(key)).toBe(false);
    await expect(s.get(key)).rejects.toBeInstanceOf(StorageNotFound);
  });
  t('chave fora do padrão ou com travessia de diretório é recusada em todas as operações', async () => {
    const s = make();
    const id = randomUUID();
    const bad = [
      '../fora.pdf', `${id}/../${id}/${id}.pdf`, `${id}/pdf/../../${id}.pdf`, `/${id}/pdf/${id}.pdf`, `${id}/pdf/${id}.exe`, `${id}/PDF/${id}.pdf`,
      `${id}/pdf/${id}.pdf/x`, `${id}//${id}.pdf`, '', 'a', `${id}/pdf/${id}.pdf\0`, `${id}/pdf/${id.slice(1)}.pdf`,
    ];
    for (const key of bad) {
      await expect(s.put(key, Buffer.from('x'), { contentType: 'application/pdf' }), `put ${JSON.stringify(key)}`).rejects.toThrow('chave de armazenamento inválida');
      await expect(s.get(key), `get ${JSON.stringify(key)}`).rejects.toThrow('chave de armazenamento inválida');
      await expect(s.delete(key), `delete ${JSON.stringify(key)}`).rejects.toThrow('chave de armazenamento inválida');
      await expect(s.exists(key), `exists ${JSON.stringify(key)}`).rejects.toThrow('chave de armazenamento inválida');
    }
  });
  t('dentro de transação, as quatro operações lançam OpenTxDuringExternalCall e nada é gravado', async () => {
    const s = make();
    const key = keyOf();
    await inTx(async () => {
      await expect(s.put(key, Buffer.from('x'), { contentType: 'application/pdf' })).rejects.toBeInstanceOf(OpenTxDuringExternalCall);
      await expect(s.get(key)).rejects.toBeInstanceOf(OpenTxDuringExternalCall);
      await expect(s.delete(key)).rejects.toBeInstanceOf(OpenTxDuringExternalCall);
      await expect(s.exists(key)).rejects.toBeInstanceOf(OpenTxDuringExternalCall);
    });
    expect(await s.exists(key)).toBe(false);
  });
});

describe('LocalDiskStore: detalhes do disco', () => {
  it('não deixa arquivo temporário, grava com modo 0600 e cria as pastas', async () => {
    const root = join(dir, randomUUID());
    const s: ObjectStore = new LocalDiskStore(root, deps);
    const tenant = randomUUID();
    const key = pdfKey(tenant, randomUUID());
    await s.put(key, Buffer.from('x'), { contentType: 'application/pdf' });
    const names = await readdir(join(root, tenant, 'pdf'));
    expect(names).toHaveLength(1);
    expect(names[0]!.endsWith('.tmp')).toBe(false);
    expect((await stat(join(root, key))).mode & 0o777).toBe(0o600);
  });
  it('em produção, chamada com transação aberta só avisa (o aviso carrega o código) e segue', async () => {
    const warns: string[] = [];
    const s: ObjectStore = new LocalDiskStore(join(dir, randomUUID()), { nodeEnv: 'production', warn: (c) => warns.push(c) });
    const key = keyOf();
    await inTx(() => s.put(key, Buffer.from('x'), { contentType: 'application/pdf' }));
    expect(warns).toEqual(['TX_OPEN_DURING_EXTERNAL_CALL']);
    expect(await s.exists(key)).toBe(true);
  });
  it('a fábrica de chave e o validador concordam', () => {
    const t = randomUUID();
    const a = randomUUID();
    expect(pdfKey(t, a)).toBe(`${t}/pdf/${a}.pdf`);
    expect(() => assertKey(pdfKey(t, a))).not.toThrow();
  });
});
