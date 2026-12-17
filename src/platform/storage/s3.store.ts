import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { assertNoOpenTx } from '../tenancy/index.js';
import { assertKey } from './keys.js';
import { StorageNotFound, type ObjectStore, type StoreDeps } from './object-store.js';

export interface S3Config {
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** Com endpoint (servidor compatível com S3), o endereço usa caminho em vez de subdomínio. */
  endpoint?: string;
}
/** Só o que a loja usa do cliente; o teste de unidade entrega um falso. */
export interface S3Like { send(command: unknown): Promise<unknown> }

const statusOf = (e: unknown): number | undefined => (e as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode;
const nameOf = (e: unknown): string | undefined => (e as { name?: string })?.name;
const isMissing = (e: unknown): boolean => statusOf(e) === 404 || nameOf(e) === 'NoSuchKey' || nameOf(e) === 'NotFound';

/** S3 ou servidor compatível. Sem criptografia de arquivo: o acesso é por rota autenticada da API. As chaves nunca aparecem em erro ou registro. */
export class S3Store implements ObjectStore {
  private readonly client: S3Like;
  constructor(private readonly cfg: S3Config, private readonly deps: StoreDeps, client?: S3Like) {
    this.client =
      client ??
      new S3Client({
        region: cfg.region,
        credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey },
        requestHandler: { connectionTimeout: 5_000, requestTimeout: 30_000 }, // sem isto, uma chamada presa segura o trabalho da fila
        // Servidor compatível nem sempre aceita a soma de verificação que o pacote envia por padrão.
        ...(cfg.endpoint ? { endpoint: cfg.endpoint, forcePathStyle: true, requestChecksumCalculation: 'WHEN_REQUIRED', responseChecksumValidation: 'WHEN_REQUIRED' } : {}),
      });
  }

  private check(key: string): void {
    assertNoOpenTx(this.deps.nodeEnv, this.deps.warn);
    assertKey(key);
  }

  async put(key: string, bytes: Buffer, opts: { contentType: string }): Promise<void> {
    this.check(key);
    await this.client.send(new PutObjectCommand({ Bucket: this.cfg.bucket, Key: key, Body: bytes, ContentType: opts.contentType, ContentLength: bytes.length }));
  }

  async get(key: string): Promise<Buffer> {
    this.check(key);
    try {
      const out = (await this.client.send(new GetObjectCommand({ Bucket: this.cfg.bucket, Key: key }))) as { Body?: { transformToByteArray(): Promise<Uint8Array> } };
      if (!out.Body) throw new StorageNotFound();
      return Buffer.from(await out.Body.transformToByteArray());
    } catch (e) {
      if (e instanceof StorageNotFound || isMissing(e)) throw new StorageNotFound();
      throw e;
    }
  }

  async delete(key: string): Promise<void> {
    this.check(key);
    await this.client.send(new DeleteObjectCommand({ Bucket: this.cfg.bucket, Key: key })); // o S3 já é idempotente
  }

  async exists(key: string): Promise<boolean> {
    this.check(key);
    try {
      await this.client.send(new HeadObjectCommand({ Bucket: this.cfg.bucket, Key: key }));
      return true;
    } catch (e) {
      if (isMissing(e)) return false;
      throw e;
    }
  }
}
