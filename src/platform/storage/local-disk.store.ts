import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import { assertNoOpenTx } from '../tenancy/index.js';
import { assertKey } from './keys.js';
import { StorageNotFound, type ObjectStore, type StoreDeps } from './object-store.js';

/** Disco local, para desenvolvimento e teste (produção recusa STORAGE_DRIVER=disk). Grava em arquivo temporário e faz `rename`, com modo 0o600. */
export class LocalDiskStore implements ObjectStore {
  private readonly root: string;
  constructor(root: string, private readonly deps: StoreDeps) {
    this.root = resolve(root);
  }

  private pathOf(key: string): string {
    assertNoOpenTx(this.deps.nodeEnv, this.deps.warn);
    assertKey(key);
    const p = resolve(this.root, key);
    if (!p.startsWith(this.root + sep)) throw new Error('chave de armazenamento inválida'); // segunda barreira, além do padrão da chave
    return p;
  }

  /** O disco não guarda o tipo do conteúdo: o tipo vem da rota que entrega o arquivo. */
  async put(key: string, bytes: Buffer): Promise<void> {
    const p = this.pathOf(key);
    await mkdir(dirname(p), { recursive: true, mode: 0o700 });
    const tmp = `${p}.${randomBytes(6).toString('hex')}.tmp`;
    try {
      await writeFile(tmp, bytes, { mode: 0o600 });
      await rename(tmp, p);
    } catch (e) {
      await rm(tmp, { force: true });
      throw e;
    }
  }

  async get(key: string): Promise<Buffer> {
    const p = this.pathOf(key);
    try {
      return await readFile(p);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') throw new StorageNotFound();
      throw e;
    }
  }

  async delete(key: string): Promise<void> {
    await rm(this.pathOf(key), { force: true });
  }

  async exists(key: string): Promise<boolean> {
    try {
      return (await stat(this.pathOf(key))).isFile();
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false;
      throw e;
    }
  }
}
