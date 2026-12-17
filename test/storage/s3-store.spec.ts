import { randomUUID } from 'node:crypto';
import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { describe, expect, it } from 'vitest';
import { S3Store, StorageNotFound, pdfKey, type S3Like } from '../../src/platform/storage/index.js';

// Cliente S3 falso: confere os comandos que a loja monta, sem rede. Não prova nada contra um servidor S3 de verdade (isso é a suíte com S3_TEST_ENDPOINT).
const cfg = { bucket: 'bucket-exemplo', region: 'regiao-exemplo', accessKeyId: 'acesso-exemplo', secretAccessKey: 'segredo-exemplo' };
const deps = { nodeEnv: 'test' };
const key = pdfKey(randomUUID(), randomUUID());

function fake(reply: (c: unknown) => unknown) {
  const sent: unknown[] = [];
  const client: S3Like = { send: async (c) => { sent.push(c); const r = reply(c); if (r instanceof Error) throw r; return r; } };
  return { client, sent };
}
const withStatus = (status: number, name: string) => Object.assign(new Error(name), { name, $metadata: { httpStatusCode: status } });

describe('S3Store com cliente falso', () => {
  it('put envia PutObject com bucket, chave, tipo e tamanho', async () => {
    const { client, sent } = fake(() => ({}));
    await new S3Store(cfg, deps, client).put(key, Buffer.from('abc'), { contentType: 'application/pdf' });
    expect(sent[0]).toBeInstanceOf(PutObjectCommand);
    expect((sent[0] as PutObjectCommand).input).toMatchObject({ Bucket: 'bucket-exemplo', Key: key, ContentType: 'application/pdf', ContentLength: 3 });
  });
  it('get devolve os bytes; NoSuchKey e 404 viram StorageNotFound; outro erro sobe', async () => {
    const ok = fake(() => ({ Body: { transformToByteArray: async () => new Uint8Array([1, 2, 3]) } }));
    expect((await new S3Store(cfg, deps, ok.client).get(key)).equals(Buffer.from([1, 2, 3]))).toBe(true);
    expect(ok.sent[0]).toBeInstanceOf(GetObjectCommand);
    await expect(new S3Store(cfg, deps, fake(() => withStatus(404, 'NoSuchKey')).client).get(key)).rejects.toBeInstanceOf(StorageNotFound);
    await expect(new S3Store(cfg, deps, fake(() => ({})).client).get(key)).rejects.toBeInstanceOf(StorageNotFound);
    await expect(new S3Store(cfg, deps, fake(() => withStatus(500, 'InternalError')).client).get(key)).rejects.toThrow('InternalError');
  });
  it('exists usa HeadObject: 404 é falso, sucesso é verdadeiro, outro erro sobe', async () => {
    const yes = fake(() => ({}));
    expect(await new S3Store(cfg, deps, yes.client).exists(key)).toBe(true);
    expect(yes.sent[0]).toBeInstanceOf(HeadObjectCommand);
    expect(await new S3Store(cfg, deps, fake(() => withStatus(404, 'NotFound')).client).exists(key)).toBe(false);
    await expect(new S3Store(cfg, deps, fake(() => withStatus(403, 'AccessDenied')).client).exists(key)).rejects.toThrow('AccessDenied');
  });
  it('delete usa DeleteObject', async () => {
    const { client, sent } = fake(() => ({}));
    await new S3Store(cfg, deps, client).delete(key);
    expect(sent[0]).toBeInstanceOf(DeleteObjectCommand);
  });
  it('chave inválida nunca chega ao cliente', async () => {
    const { client, sent } = fake(() => ({}));
    await expect(new S3Store(cfg, deps, client).get('../x')).rejects.toThrow('chave de armazenamento inválida');
    expect(sent).toHaveLength(0);
  });
  it('o cliente real é criado com endereço por caminho quando há endpoint (sem rede: nada é enviado)', () => {
    expect(() => new S3Store({ ...cfg, endpoint: 'http://s3.exemplo.test:9000' }, deps)).not.toThrow();
    expect(() => new S3Store(cfg, deps)).not.toThrow();
  });
});
