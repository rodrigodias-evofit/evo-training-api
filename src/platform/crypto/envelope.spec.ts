// HIST-ET-023, critério 3: cifragem em envelope (AES-256-GCM, uma chave por arquivo, embrulhada pela chave mestra).
import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { open, ringFromEnv, seal, type KeyRing } from './envelope.js';

const ring = (current = 1, keys: Array<[number, Buffer]> = [[1, randomBytes(32)]]): KeyRing => ({ current, keys: new Map(keys) });
const ID = '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';
const OTHER = '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5c';

describe('envelope', () => {
  it('ida e volta devolve os mesmos bytes; a DEK embrulhada tem 60 bytes; o texto cifrado não contém o original', () => {
    const r = ring();
    const plain = randomBytes(5000);
    const b = seal(plain, ID, r);
    expect(b.dekWrapped).toHaveLength(60);
    expect(b.nonce).toHaveLength(12);
    expect(b.ciphertext).toHaveLength(plain.length + 16);
    expect(b.ciphertext.includes(plain.subarray(0, 64))).toBe(false);
    expect(open(b, ID, r).equals(plain)).toBe(true);
  });

  it('trocar um byte do texto cifrado, da etiqueta, do nonce ou da DEK embrulhada lança erro', () => {
    const r = ring();
    const b = seal(Buffer.from('conteudo de exemplo'), ID, r);
    const flip = (buf: Buffer, i: number) => { const c = Buffer.from(buf); c[i] = c[i]! ^ 1; return c; };
    expect(() => open({ ...b, ciphertext: flip(b.ciphertext, 0) }, ID, r)).toThrow();
    expect(() => open({ ...b, ciphertext: flip(b.ciphertext, b.ciphertext.length - 1) }, ID, r)).toThrow();
    expect(() => open({ ...b, nonce: flip(b.nonce, 3) }, ID, r)).toThrow();
    expect(() => open({ ...b, dekWrapped: flip(b.dekWrapped, 20) }, ID, r)).toThrow();
  });

  it('outro id (dado associado) ou outra versão de chave lança erro', () => {
    const r = ring();
    const b = seal(Buffer.from('conteudo'), ID, r);
    expect(() => open(b, OTHER, r)).toThrow();
    expect(() => open({ ...b, keyVersion: 2 }, ID, r)).toThrow('KEY_VERSION_UNKNOWN');
    const other = ring(1, [[1, randomBytes(32)]]);
    expect(() => open(b, ID, other)).toThrow();
  });

  it('100 cifragens: 100 nonces e 100 DEKs embrulhadas diferentes', () => {
    const r = ring();
    const plain = Buffer.from('mesmo conteudo');
    const blobs = Array.from({ length: 100 }, () => seal(plain, ID, r));
    expect(new Set(blobs.map((b) => b.nonce.toString('hex'))).size).toBe(100);
    expect(new Set(blobs.map((b) => b.dekWrapped.subarray(12, 44).toString('hex'))).size).toBe(100);
    expect(new Set(blobs.map((b) => b.ciphertext.toString('hex'))).size).toBe(100);
  });

  it('girar a chave: com a versão 2 atual e a 1 no anel, as fotos antigas abrem e as novas saem na versão 2', () => {
    const k1 = randomBytes(32);
    const old = seal(Buffer.from('antiga'), ID, ring(1, [[1, k1]]));
    const rotated = ring(2, [[1, k1], [2, randomBytes(32)]]);
    expect(open(old, ID, rotated).toString()).toBe('antiga');
    const fresh = seal(Buffer.from('nova'), ID, rotated);
    expect(fresh.keyVersion).toBe(2);
    expect(open(fresh, ID, rotated).toString()).toBe('nova');
  });

  it('ringFromEnv aceita só 32 bytes em base64 e nunca põe o valor no erro', () => {
    const ok = randomBytes(32).toString('base64');
    expect(ringFromEnv({ PHOTO_MASTER_KEY: ok }).keys.get(1)).toHaveLength(32);
    const bad = randomBytes(16).toString('base64');
    expect(() => ringFromEnv({ PHOTO_MASTER_KEY: bad })).toThrow('PHOTO_MASTER_KEY inválida');
    try { ringFromEnv({ PHOTO_MASTER_KEY: bad }); } catch (e) { expect(String(e)).not.toContain(bad); }
    expect(() => ringFromEnv({})).toThrow('PHOTO_MASTER_KEY ausente');
  });
});
