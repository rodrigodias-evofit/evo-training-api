import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * Cifragem em envelope (HIST-ET-023; a HIST-ET-027 também usa). Cada arquivo tem a sua chave de dado (DEK) de 32 bytes, usada uma vez,
 * com AES-256-GCM. A DEK é embrulhada pela chave mestra (KEK) da versão atual do anel. O dado associado prende o texto cifrado e a DEK ao id:
 * trocar o id, um byte ou a versão da chave faz a abertura falhar. Nenhuma chave aparece em erro ou registro.
 */
export interface KeyRing {
  current: number;
  /** Cada chave tem 32 bytes. */
  keys: ReadonlyMap<number, Buffer>;
}
export interface SealedBlob {
  /** Texto cifrado mais a etiqueta de 16 bytes. É isto que vai para o armazenamento. */
  ciphertext: Buffer;
  /** Nonce de 12 bytes do arquivo. */
  nonce: Buffer;
  /** nonce (12) + DEK cifrada (32) + etiqueta (16) = 60 bytes. */
  dekWrapped: Buffer;
  keyVersion: number;
}

const TAG = 16;
const NONCE = 12;

export function seal(plain: Buffer, id: string, ring: KeyRing): SealedBlob {
  const kek = ring.keys.get(ring.current);
  if (!kek || kek.length !== 32) throw new Error('KEY_VERSION_UNKNOWN');
  const dek = randomBytes(32);
  const nonce = randomBytes(NONCE);
  try {
    const c = createCipheriv('aes-256-gcm', dek, nonce);
    c.setAAD(Buffer.from(`file:${id}`));
    const ciphertext = Buffer.concat([c.update(plain), c.final(), c.getAuthTag()]);
    const wn = randomBytes(NONCE);
    const w = createCipheriv('aes-256-gcm', kek, wn);
    w.setAAD(Buffer.from(`dek:${id}`));
    const dekWrapped = Buffer.concat([wn, w.update(dek), w.final(), w.getAuthTag()]);
    return { ciphertext, nonce, dekWrapped, keyVersion: ring.current };
  } finally {
    dek.fill(0);
  }
}

export function open(b: SealedBlob, id: string, ring: KeyRing): Buffer {
  const kek = ring.keys.get(b.keyVersion);
  if (!kek) throw new Error('KEY_VERSION_UNKNOWN');
  if (b.dekWrapped.length !== NONCE + 32 + TAG || b.nonce.length !== NONCE || b.ciphertext.length < TAG) throw new Error('SEALED_BLOB_INVALID');
  const wn = b.dekWrapped.subarray(0, NONCE);
  const wt = b.dekWrapped.subarray(b.dekWrapped.length - TAG);
  const wc = b.dekWrapped.subarray(NONCE, b.dekWrapped.length - TAG);
  const u = createDecipheriv('aes-256-gcm', kek, wn);
  u.setAAD(Buffer.from(`dek:${id}`));
  u.setAuthTag(wt);
  const dek = Buffer.concat([u.update(wc), u.final()]);
  try {
    const tag = b.ciphertext.subarray(b.ciphertext.length - TAG);
    const ct = b.ciphertext.subarray(0, b.ciphertext.length - TAG);
    const d = createDecipheriv('aes-256-gcm', dek, b.nonce);
    d.setAAD(Buffer.from(`file:${id}`));
    d.setAuthTag(tag);
    return Buffer.concat([d.update(ct), d.final()]);
  } finally {
    dek.fill(0);
  }
}

/** Anel com uma chave (versão 1) vinda do ambiente. A mensagem de erro nunca traz o valor. */
export function ringFromEnv(env: { PHOTO_MASTER_KEY?: string }): KeyRing {
  if (!env.PHOTO_MASTER_KEY) throw new Error('PHOTO_MASTER_KEY ausente');
  const key = Buffer.from(env.PHOTO_MASTER_KEY, 'base64');
  if (key.length !== 32) throw new Error('PHOTO_MASTER_KEY inválida');
  return { current: 1, keys: new Map([[1, key]]) };
}
