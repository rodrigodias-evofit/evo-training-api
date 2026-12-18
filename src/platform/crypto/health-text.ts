import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import type { KeyRing } from './envelope.js';

/**
 * Texto livre de saúde cifrado na aplicação (migrações 031 e 032). AES-256-GCM, nonce de 12 bytes por gravação.
 * A chave de cada versão é derivada (HKDF-SHA256) da chave mestra da mesma versão do anel PHOTO_MASTER_KEY: uma só chave guardada no cofre,
 * mas a chave do texto nunca é a mesma das fotos e das exportações.
 * Formato gravado (bytea): formato (1 byte) + versão da chave (2 bytes) + nonce (12) + texto cifrado + etiqueta (16).
 * O dado associado prende o texto à linha: tabela, coluna, equipe, id e versão. Copiar o valor para outra linha, outra coluna ou outra equipe
 * faz a abertura falhar. Nenhuma chave e nenhum texto aparecem em erro ou registro.
 */
export interface HealthTextRef {
  table: HealthTextTable;
  column: string;
  tenantId: string;
  id: string;
}

/** Colunas cifradas. `plain` é a coluna de texto puro que a 032 apaga; `json` diz que o texto é JSON (jsonb antes). */
export const HEALTH_TEXT_FIELDS = [
  { table: 'injuries', plain: 'note', enc: 'note_enc', json: false },
  { table: 'pain_alerts', plain: 'note', enc: 'note_enc', json: false },
  { table: 'workout_sessions', plain: 'note', enc: 'note_enc', json: false },
  { table: 'meals', plain: 'description', enc: 'description_enc', json: false },
  { table: 'meal_analyses', plain: 'foods', enc: 'foods_enc', json: true },
] as const;
export type HealthTextField = (typeof HEALTH_TEXT_FIELDS)[number];
export type HealthTextTable = HealthTextField['table'];

const FORMAT = 1;
const HEAD = 3;
const NONCE = 12;
const TAG = 16;
const INFO = Buffer.from('evo-training/health-text/v1');

/** Anel do texto de saúde: mesma versão atual e mesmas versões do anel mestre, com a chave derivada por HKDF. */
export function healthTextRing(master: KeyRing): KeyRing {
  const keys = new Map<number, Buffer>();
  for (const [version, key] of master.keys) keys.set(version, Buffer.from(hkdfSync('sha256', key, Buffer.alloc(0), INFO, 32)));
  return { current: master.current, keys };
}

const aad = (r: HealthTextRef, version: number): Buffer =>
  Buffer.from(`health-text:${FORMAT}:${version}:${r.table}.${r.column}:${r.tenantId.toLowerCase()}:${r.id.toLowerCase()}`);

export function sealText(plain: string, ref: HealthTextRef, ring: KeyRing): Buffer {
  const key = ring.keys.get(ring.current);
  if (!key || key.length !== 32) throw new Error('KEY_VERSION_UNKNOWN');
  const head = Buffer.alloc(HEAD);
  head[0] = FORMAT;
  head.writeUInt16BE(ring.current, 1);
  const nonce = randomBytes(NONCE);
  const c = createCipheriv('aes-256-gcm', key, nonce);
  c.setAAD(aad(ref, ring.current));
  return Buffer.concat([head, nonce, c.update(plain, 'utf8'), c.final(), c.getAuthTag()]);
}

/** Versão da chave gravada no valor. Valor fora do formato: SEALED_TEXT_INVALID. */
export function textKeyVersion(blob: Uint8Array): number {
  const b = Buffer.from(blob);
  if (b.length < HEAD + NONCE + TAG || b[0] !== FORMAT) throw new Error('SEALED_TEXT_INVALID');
  return b.readUInt16BE(1);
}

/** Abre com a chave da versão gravada, que pode ser anterior à atual. Linha errada, byte trocado ou versão fora do anel: lança erro. */
export function openText(blob: Uint8Array, ref: HealthTextRef, ring: KeyRing): string {
  const b = Buffer.from(blob);
  const version = textKeyVersion(b);
  const key = ring.keys.get(version);
  if (!key) throw new Error('KEY_VERSION_UNKNOWN');
  const nonce = b.subarray(HEAD, HEAD + NONCE);
  const tag = b.subarray(b.length - TAG);
  const d = createDecipheriv('aes-256-gcm', key, nonce);
  d.setAAD(aad(ref, version));
  d.setAuthTag(tag);
  return Buffer.concat([d.update(b.subarray(HEAD + NONCE, b.length - TAG)), d.final()]).toString('utf8');
}
