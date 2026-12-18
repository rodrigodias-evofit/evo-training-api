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
    return { ciphertext, nonce, dekWrapped: wrapDek(dek, id, kek), keyVersion: ring.current };
  } finally {
    dek.fill(0);
  }
}

function wrapDek(dek: Buffer, id: string, kek: Buffer): Buffer {
  const wn = randomBytes(NONCE);
  const w = createCipheriv('aes-256-gcm', kek, wn);
  w.setAAD(Buffer.from(`dek:${id}`));
  return Buffer.concat([wn, w.update(dek), w.final(), w.getAuthTag()]);
}

/** Abre a DEK com a chave mestra da versão gravada. Versão fora do anel: KEY_VERSION_UNKNOWN. */
function unwrapDek(dekWrapped: Buffer, keyVersion: number, id: string, ring: KeyRing): Buffer {
  const kek = ring.keys.get(keyVersion);
  if (!kek) throw new Error('KEY_VERSION_UNKNOWN');
  if (dekWrapped.length !== NONCE + 32 + TAG) throw new Error('SEALED_BLOB_INVALID');
  const wn = dekWrapped.subarray(0, NONCE);
  const wt = dekWrapped.subarray(dekWrapped.length - TAG);
  const wc = dekWrapped.subarray(NONCE, dekWrapped.length - TAG);
  const u = createDecipheriv('aes-256-gcm', kek, wn);
  u.setAAD(Buffer.from(`dek:${id}`));
  u.setAuthTag(wt);
  return Buffer.concat([u.update(wc), u.final()]);
}

/** Abre com a chave mestra da versão gravada no arquivo (`keyVersion`), que pode ser uma versão anterior do anel. */
export function open(b: SealedBlob, id: string, ring: KeyRing): Buffer {
  if (!ring.keys.has(b.keyVersion)) throw new Error('KEY_VERSION_UNKNOWN');
  if (b.dekWrapped.length !== NONCE + 32 + TAG || b.nonce.length !== NONCE || b.ciphertext.length < TAG) throw new Error('SEALED_BLOB_INVALID');
  const dek = unwrapDek(b.dekWrapped, b.keyVersion, id, ring);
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

/**
 * Rotação: embrulha de novo a DEK com a chave mestra atual. O conteúdo não é decifrado nem muda; só a DEK embrulhada e a versão.
 * A DEK aberta é apagada da memória no fim.
 */
export function rewrap(dekWrapped: Buffer, keyVersion: number, id: string, ring: KeyRing): { dekWrapped: Buffer; keyVersion: number } {
  const kek = ring.keys.get(ring.current);
  if (!kek || kek.length !== 32) throw new Error('KEY_VERSION_UNKNOWN');
  const dek = unwrapDek(dekWrapped, keyVersion, id, ring);
  try {
    return { dekWrapped: wrapDek(dek, id, kek), keyVersion: ring.current };
  } finally {
    dek.fill(0);
  }
}

const B64_32 = /^[A-Za-z0-9+/]+={0,2}$/;
const MAX_VERSION = 32767; // key_version é smallint

/**
 * Lê PHOTO_MASTER_KEYS_OLD: chaves anteriores no formato `<versão>:<base64 de 32 bytes>`, separadas por vírgula.
 * Erro de formato lança uma mensagem sem o valor. Vazio ou ausente: anel sem chaves anteriores.
 */
export function parseOldKeys(raw: string | undefined): Map<number, Buffer> {
  const out = new Map<number, Buffer>();
  for (const item of (raw ?? '').split(',').map((x) => x.trim()).filter(Boolean)) {
    const m = /^([0-9]{1,5}):(.+)$/.exec(item);
    const version = m ? Number(m[1]) : NaN;
    if (!m || !Number.isInteger(version) || version < 1 || version > MAX_VERSION) throw new Error('PHOTO_MASTER_KEYS_OLD: versão inválida');
    if (!B64_32.test(m[2]!) || Buffer.from(m[2]!, 'base64').length !== 32) throw new Error(`PHOTO_MASTER_KEYS_OLD: a chave da versão ${version} precisa ser base64 de 32 bytes`);
    if (out.has(version)) throw new Error(`PHOTO_MASTER_KEYS_OLD: versão ${version} repetida`);
    out.set(version, Buffer.from(m[2]!, 'base64'));
  }
  return out;
}

/**
 * Anel vindo do ambiente. A chave atual é PHOTO_MASTER_KEY, na versão PHOTO_MASTER_KEY_VERSION (padrão 1).
 * As anteriores vêm de PHOTO_MASTER_KEYS_OLD e servem só para abrir. Sem as duas variáveis novas, o anel é o de antes: só a versão 1.
 * A mensagem de erro nunca traz o valor.
 */
export function ringFromEnv(env: { PHOTO_MASTER_KEY?: string; PHOTO_MASTER_KEY_VERSION?: number; PHOTO_MASTER_KEYS_OLD?: string }): KeyRing {
  if (!env.PHOTO_MASTER_KEY) throw new Error('PHOTO_MASTER_KEY ausente');
  const key = Buffer.from(env.PHOTO_MASTER_KEY, 'base64');
  if (key.length !== 32) throw new Error('PHOTO_MASTER_KEY inválida');
  const current = env.PHOTO_MASTER_KEY_VERSION ?? 1;
  if (!Number.isInteger(current) || current < 1 || current > MAX_VERSION) throw new Error('PHOTO_MASTER_KEY_VERSION inválida');
  const keys = parseOldKeys(env.PHOTO_MASTER_KEYS_OLD);
  if (keys.has(current)) throw new Error('PHOTO_MASTER_KEYS_OLD repete a versão atual');
  keys.set(current, key);
  return { current, keys };
}
