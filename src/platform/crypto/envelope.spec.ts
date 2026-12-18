// HIST-ET-023, critério 3: cifragem em envelope (AES-256-GCM, uma chave por arquivo, embrulhada pela chave mestra).
import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { open, rewrap, ringFromEnv, seal, type KeyRing } from './envelope.js';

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

  it('ringFromEnv monta o anel com a versão atual e as anteriores; sem as variáveis novas, só a versão 1', () => {
    const [k1, k2] = [randomBytes(32), randomBytes(32)];
    const old = seal(Buffer.from('antiga'), ID, ringFromEnv({ PHOTO_MASTER_KEY: k1.toString('base64') }));
    expect(old.keyVersion).toBe(1);
    const r = ringFromEnv({ PHOTO_MASTER_KEY: k2.toString('base64'), PHOTO_MASTER_KEY_VERSION: 2, PHOTO_MASTER_KEYS_OLD: `1:${k1.toString('base64')}` });
    expect(r.current).toBe(2);
    expect([...r.keys.keys()].sort()).toEqual([1, 2]);
    expect(open(old, ID, r).toString()).toBe('antiga'); // abre com a versão gravada
    expect(seal(Buffer.from('nova'), ID, r).keyVersion).toBe(2); // fecha com a atual
  });

  it('ringFromEnv recusa chave anterior mal escrita, versão repetida ou igual à atual, sem pôr o valor no erro', () => {
    const cur = randomBytes(32).toString('base64');
    const short = randomBytes(16).toString('base64');
    const cases: Array<Record<string, unknown>> = [
      { PHOTO_MASTER_KEYS_OLD: `1:${short}` },
      { PHOTO_MASTER_KEYS_OLD: `x:${cur}` },
      { PHOTO_MASTER_KEYS_OLD: `0:${cur}` },
      { PHOTO_MASTER_KEYS_OLD: `1:${cur},1:${cur}`, PHOTO_MASTER_KEY_VERSION: 2 },
      { PHOTO_MASTER_KEYS_OLD: `2:${cur}`, PHOTO_MASTER_KEY_VERSION: 2 },
    ];
    for (const c of cases) {
      let err = '';
      try { ringFromEnv({ PHOTO_MASTER_KEY: cur, PHOTO_MASTER_KEY_VERSION: 3, ...c }); } catch (e) { err = String(e); }
      expect(err, JSON.stringify(Object.keys(c))).not.toBe('');
      expect(err).not.toContain(cur);
      expect(err).not.toContain(short);
    }
  });

  it('rewrap: troca só a DEK embrulhada e a versão; o texto cifrado fica igual e abre sem a chave antiga', () => {
    const [k1, k2] = [randomBytes(32), randomBytes(32)];
    const plain = randomBytes(2000);
    const b = seal(plain, ID, ring(1, [[1, k1]]));
    const w = rewrap(b.dekWrapped, b.keyVersion, ID, ring(2, [[1, k1], [2, k2]]));
    expect(w.keyVersion).toBe(2);
    expect(w.dekWrapped).toHaveLength(60);
    expect(w.dekWrapped.equals(b.dekWrapped)).toBe(false);
    expect(open({ ...b, ...w }, ID, ring(2, [[2, k2]])).equals(plain)).toBe(true); // a chave 1 já pode sair do anel
    expect(() => rewrap(b.dekWrapped, 1, OTHER, ring(2, [[1, k1], [2, k2]]))).toThrow(); // o id continua preso à DEK
    expect(() => rewrap(b.dekWrapped, 1, ID, ring(2, [[2, k2]]))).toThrow('KEY_VERSION_UNKNOWN');
  });
});
