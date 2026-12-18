import type { INestApplicationContext } from '@nestjs/common';
import { ENV } from '../platform/config/config.module.js';
import type { Env } from '../platform/config/config.schema.js';
import { PhotoService } from '../modules/media/index.js';
import { ExportService } from '../modules/privacy/index.js';
import { ringFromEnv, type KeyBatch, type KeyRing } from '../platform/crypto/index.js';
import { Db, GateService } from '../platform/db/index.js';
import type { CliCommand } from './command.js';
import { rewrapHealthText } from './health-text.js';

const BATCH = 200;
const FIRST_ID = '00000000-0000-0000-0000-000000000000';

export interface RewrapResult {
  photos: number;
  exports: number;
  /** Textos de saúde cifrados de novo com a versão atual (todas as equipes, ativas e desativadas). */
  healthText: number;
  /** DEKs e textos que não abriram com o anel (versão fora do anel ou dado corrompido). Ficam como estão. */
  failed: number;
  version: number;
}

type Batcher = (ring: KeyRing, after: string, limit: number) => Promise<KeyBatch>;

/**
 * Rotação da chave mestra: embrulha de novo, com a chave atual, as DEKs de fotos (módulo media) e de exportações (módulo privacy)
 * gravadas com versão anterior. Só a DEK embrulhada e a versão mudam; o arquivo cifrado no armazenamento não é lido nem decifrado.
 * Roda com o papel `app`, uma equipe ativa por vez (Db.asTenant), em lotes de 200 por transação, em ordem de id.
 * O texto de saúde (migração 031) não tem DEK: ele é aberto com a versão gravada e cifrado de novo com a atual, em todas as equipes.
 */
export async function rewrapKeys(app: INestApplicationContext, ring: KeyRing): Promise<RewrapResult> {
  const db = app.get(Db);
  const photos = app.get(PhotoService);
  const exportsSvc = app.get(ExportService);
  const result: RewrapResult = { photos: 0, exports: 0, healthText: 0, failed: 0, version: ring.current };
  const run = async (tenantId: string, batch: Batcher): Promise<number> => {
    let done = 0;
    for (let after = FIRST_ID; ; ) {
      const b = await db.asTenant(tenantId, () => batch(ring, after, BATCH));
      done += b.done;
      result.failed += b.failed;
      if (b.seen < BATCH || !b.last) return done;
      after = b.last;
    }
  };
  for (const tenantId of await app.get(GateService).activeTenants()) {
    result.photos += await run(tenantId, (r, a, l) => photos.rewrapKeys(r, a, l));
    result.exports += await run(tenantId, (r, a, l) => exportsSvc.rewrapKeys(r, a, l));
  }
  const text = await rewrapHealthText(app, ring);
  result.healthText = text.done;
  result.failed += text.failed;
  return result;
}

export const keysRewrap: CliCommand = {
  name: 'keys:rewrap',
  description: 'Embrulha de novo, com a chave mestra atual, as chaves de fotos e exportações, e cifra de novo o texto de saúde gravado com versão anterior',
  role: 'app',
  async run(_args: string[], app: INestApplicationContext): Promise<number> {
    const ring = ringFromEnv(app.get<Env>(ENV));
    const r = await rewrapKeys(app, ring);
    console.log(`Versão atual: ${r.version}. Fotos: ${r.photos}. Exportações: ${r.exports}. Textos de saúde: ${r.healthText}.`);
    if (r.failed === 0) return 0;
    console.error(
      `${r.failed} chaves ou textos de saúde não abriram com o anel e ficaram na versão antiga. Confira PHOTO_MASTER_KEYS_OLD (falta a chave de alguma versão?) e rode de novo.`,
    );
    return 1;
  },
};
