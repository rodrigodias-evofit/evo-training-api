// Texto de saúde cifrado (migrações 031 e 032) para semente e conferência de teste. Usa o mesmo anel que a API de teste lê do ambiente.
import './env.js'; // garante PHOTO_MASTER_KEY de teste antes de montar o anel
import { healthTextRing, openText, ringFromEnv, sealText, type HealthTextTable, type KeyRing } from '../../src/platform/crypto/index.js';

const env = () => ({
  PHOTO_MASTER_KEY: process.env.PHOTO_MASTER_KEY,
  PHOTO_MASTER_KEY_VERSION: process.env.PHOTO_MASTER_KEY_VERSION ? Number(process.env.PHOTO_MASTER_KEY_VERSION) : undefined,
  PHOTO_MASTER_KEYS_OLD: process.env.PHOTO_MASTER_KEYS_OLD || undefined,
});
export const testHealthRing = (): KeyRing => healthTextRing(ringFromEnv(env()));

/** Coluna de texto puro (o nome entra no dado associado), como em `HEALTH_TEXT_FIELDS`. */
const COLUMN: Record<HealthTextTable, string> = { injuries: 'note', pain_alerts: 'note', workout_sessions: 'note', meals: 'description', meal_analyses: 'foods' };

/** Valor cifrado da linha `id` da equipe `tenantId`. `null` fica `null`. */
export function sealHealth(table: HealthTextTable, tenantId: string, id: string, text: string | null): Buffer | null {
  return text === null ? null : sealText(text, { table, column: COLUMN[table], tenantId, id }, testHealthRing());
}

/** Abre o valor da linha. Lança erro se o valor não é desta linha, desta equipe ou desta tabela. */
export function openHealth(table: HealthTextTable, tenantId: string, id: string, blob: Uint8Array | null): string | null {
  return blob === null ? null : openText(blob, { table, column: COLUMN[table], tenantId, id }, testHealthRing());
}
