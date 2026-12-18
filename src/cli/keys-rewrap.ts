import type { INestApplicationContext } from '@nestjs/common';
import { ENV } from '../platform/config/config.module.js';
import type { Env } from '../platform/config/config.schema.js';
import { rewrap, ringFromEnv, type KeyRing } from '../platform/crypto/index.js';
import { Db, GateService } from '../platform/db/index.js';
import type { CliCommand } from './command.js';

const BATCH = 200;

interface WrappedRow {
  id: string;
  dek_wrapped: Buffer;
  key_version: number;
}

export interface RewrapResult {
  photos: number;
  exports: number;
  /** DEKs que não abriram com o anel (versão fora do anel ou dado corrompido). Ficam como estão. */
  failed: number;
  version: number;
}

const TABLES = ['photos', 'export_requests'] as const;

/**
 * Rotação da chave mestra: embrulha de novo, com a chave atual, as DEKs de fotos e de exportações gravadas com versão anterior.
 * Só a DEK embrulhada e a versão mudam; o arquivo cifrado no armazenamento não é lido nem decifrado.
 * Roda com o papel `app`, uma equipe ativa por vez (Db.asTenant), em lotes de 200 por transação, em ordem de id.
 * O UPDATE confere a versão e a DEK lidas: uma linha que mudou no meio do caminho fica como está e entra na rodada seguinte.
 */
export async function rewrapKeys(db: Db, gate: GateService, ring: KeyRing): Promise<RewrapResult> {
  const result: RewrapResult = { photos: 0, exports: 0, failed: 0, version: ring.current };
  for (const tenantId of await gate.activeTenants()) {
    for (const table of TABLES) {
      let after = '00000000-0000-0000-0000-000000000000';
      for (;;) {
        const rows = await db.asTenant(tenantId, () =>
          db.transaction(async () => {
            const found =
              table === 'photos'
                ? await db.client().$queryRaw<WrappedRow[]>`
                    SELECT id, dek_wrapped, key_version::int AS key_version FROM photos
                    WHERE key_version <> ${ring.current}::smallint AND id > ${after}::uuid ORDER BY id LIMIT ${BATCH}`
                : await db.client().$queryRaw<WrappedRow[]>`
                    SELECT id, dek_wrapped, key_version::int AS key_version FROM export_requests
                    WHERE dek_wrapped IS NOT NULL AND key_version IS NOT NULL AND key_version <> ${ring.current}::smallint
                      AND id > ${after}::uuid ORDER BY id LIMIT ${BATCH}`;
            for (const r of found) {
              const old = Buffer.from(r.dek_wrapped);
              let w: { dekWrapped: Buffer; keyVersion: number };
              try {
                w = rewrap(old, r.key_version, r.id, ring);
              } catch {
                result.failed++; // nunca a mensagem nem a chave
                continue;
              }
              const n =
                table === 'photos'
                  ? await db.client().$executeRaw`
                      UPDATE photos SET dek_wrapped = ${w.dekWrapped}, key_version = ${w.keyVersion}::smallint
                      WHERE id = ${r.id}::uuid AND key_version = ${r.key_version}::smallint AND dek_wrapped = ${old}`
                  : await db.client().$executeRaw`
                      UPDATE export_requests SET dek_wrapped = ${w.dekWrapped}, key_version = ${w.keyVersion}::smallint
                      WHERE id = ${r.id}::uuid AND key_version = ${r.key_version}::smallint AND dek_wrapped = ${old}`;
              if (table === 'photos') result.photos += n;
              else result.exports += n;
            }
            return found;
          }),
        );
        if (rows.length > 0) after = rows[rows.length - 1]!.id;
        if (rows.length < BATCH) break;
      }
    }
  }
  return result;
}

export const keysRewrap: CliCommand = {
  name: 'keys:rewrap',
  description: 'Embrulha de novo, com a chave mestra atual, as chaves de fotos e exportações gravadas com versão anterior',
  role: 'app',
  async run(_args: string[], app: INestApplicationContext): Promise<number> {
    const ring = ringFromEnv(app.get<Env>(ENV));
    const r = await rewrapKeys(app.get(Db), app.get(GateService), ring);
    console.log(`Versão atual: ${r.version}. Fotos: ${r.photos}. Exportações: ${r.exports}.`);
    if (r.failed === 0) return 0;
    console.error(
      `${r.failed} chaves não abriram com o anel e ficaram na versão antiga. Confira PHOTO_MASTER_KEYS_OLD (falta a chave de alguma versão?) e rode de novo.`,
    );
    return 1;
  },
};
