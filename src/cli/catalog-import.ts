import type { INestApplicationContext } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { parseCatalogFile, type CatalogFile } from '../modules/catalog/domain/catalog-file.js';
import { Db } from '../platform/db/index.js';
import { nameKey } from '../platform/text/index.js';
import type { CliCommand } from './command.js';

export interface ImportCounts {
  created: number;
  updated: number;
  archived: number;
  same: number;
}
interface Existing {
  id: string;
  name_pt: string;
  name_key: string;
  pattern_code: string;
  kind: string;
  video_query: string;
  is_technique: boolean;
  high_impact: boolean;
  stress_regions: string[];
  archived: boolean;
}
const sameSet = (a: string[], b: string[]) => a.length === b.length && [...a].sort().join(',') === [...b].sort().join(',');

/**
 * Grava o catálogo base (tenant_id nulo) numa transação só, com o papel evo_ops. Pode rodar de novo: só toca o que mudou.
 * Não apaga nada: nem exercício da equipe (a política do papel nem o enxerga) nem base que saiu do arquivo.
 */
export function importCatalog(db: Db, file: CatalogFile): Promise<ImportCounts> {
  return db.globalTransaction(async () => {
    const c = db.client();
    const counts: ImportCounts = { created: 0, updated: 0, archived: 0, same: 0 };
    const state = new Map<string, 'created' | 'updated' | 'archived' | 'same'>();
    const ids = new Map<string, string>();

    for (const e of file.exercises) {
      const key = nameKey(e.namePt);
      const regions = [...e.stressRegions];
      const found = await c.$queryRaw<Existing[]>`
        SELECT id, name_pt, name_key, pattern_code, kind, video_query, is_technique, high_impact, stress_regions, (archived_at IS NOT NULL) AS archived
        FROM exercises WHERE tenant_id IS NULL AND slug = ${e.slug}`;
      const cur = found[0];
      const wantArchived = e.archived === true;
      let id: string;
      let changed = false;
      let archivedNow = false;
      if (!cur) {
        const r = await c.$queryRaw<{ id: string }[]>`
          INSERT INTO exercises (tenant_id, slug, name_pt, name_key, pattern_code, kind, video_query, is_technique, high_impact, stress_regions, archived_at)
          VALUES (NULL, ${e.slug}, ${e.namePt}, ${key}, ${e.pattern}, ${e.kind}, ${e.videoQuery}, ${e.isTechnique}, ${e.highImpact}, ${regions}::text[],
            ${wantArchived ? new Date() : null}::timestamptz)
          RETURNING id`;
        id = r[0]!.id;
        counts.created += 1;
        if (wantArchived) counts.archived += 1;
        state.set(e.slug, 'created');
        for (const q of e.equipment) await c.$executeRaw`INSERT INTO exercise_equipment (tenant_id, exercise_id, equipment_code) VALUES (NULL, ${id}::uuid, ${q})`;
        ids.set(e.slug, id);
        continue;
      }
      id = cur.id;
      const fieldsChanged =
        cur.name_pt !== e.namePt || cur.name_key !== key || cur.pattern_code !== e.pattern || cur.kind !== e.kind || cur.video_query !== e.videoQuery ||
        cur.is_technique !== e.isTechnique || cur.high_impact !== e.highImpact || !sameSet(cur.stress_regions, regions);
      if (fieldsChanged) {
        await c.$executeRaw`
          UPDATE exercises SET name_pt = ${e.namePt}, name_key = ${key}, pattern_code = ${e.pattern}, kind = ${e.kind}, video_query = ${e.videoQuery},
            is_technique = ${e.isTechnique}, high_impact = ${e.highImpact}, stress_regions = ${regions}::text[]
          WHERE id = ${id}::uuid AND tenant_id IS NULL`;
        changed = true;
      }
      if (wantArchived && !cur.archived) {
        await c.$executeRaw`UPDATE exercises SET archived_at = now() WHERE id = ${id}::uuid AND tenant_id IS NULL`;
        counts.archived += 1;
        archivedNow = true;
      } else if (!wantArchived && cur.archived) {
        await c.$executeRaw`UPDATE exercises SET archived_at = NULL WHERE id = ${id}::uuid AND tenant_id IS NULL`;
        changed = true;
      }
      const eq = (await c.$queryRaw<{ equipment_code: string }[]>`SELECT equipment_code FROM exercise_equipment WHERE exercise_id = ${id}::uuid`).map((r) => r.equipment_code);
      if (!sameSet(eq, e.equipment)) {
        await c.$executeRaw`DELETE FROM exercise_equipment WHERE exercise_id = ${id}::uuid`;
        for (const q of e.equipment) await c.$executeRaw`INSERT INTO exercise_equipment (tenant_id, exercise_id, equipment_code) VALUES (NULL, ${id}::uuid, ${q})`;
        changed = true;
      }
      ids.set(e.slug, id);
      if (changed) {
        counts.updated += 1;
        state.set(e.slug, 'updated');
      } else state.set(e.slug, archivedNow ? 'archived' : 'same');
    }

    // Segunda passada: o substituto de equipment[0]. Fica só esse (o catálogo base não tem outros).
    for (const e of file.exercises) {
      const id = ids.get(e.slug)!;
      const want = e.equipment.length > 0 && e.substitute !== null ? { missing: e.equipment[0]!, sub: ids.get(e.substitute)! } : null;
      const cur = await c.$queryRaw<{ id: string; missing_equipment_code: string; substitute_id: string }[]>`
        SELECT id, missing_equipment_code, substitute_id FROM exercise_substitutes WHERE exercise_id = ${id}::uuid AND tenant_id IS NULL`;
      const ok = want === null ? cur.length === 0 : cur.length === 1 && cur[0]!.missing_equipment_code === want.missing && cur[0]!.substitute_id === want.sub;
      if (ok) continue;
      await c.$executeRaw`DELETE FROM exercise_substitutes WHERE exercise_id = ${id}::uuid AND tenant_id IS NULL`;
      if (want) {
        await c.$executeRaw`
          INSERT INTO exercise_substitutes (tenant_id, exercise_id, missing_equipment_code, substitute_id) VALUES (NULL, ${id}::uuid, ${want.missing}, ${want.sub}::uuid)`;
      }
      if (state.get(e.slug) === 'same') {
        state.set(e.slug, 'updated');
        counts.updated += 1;
      }
    }
    counts.same = [...state.values()].filter((s) => s === 'same').length;
    return counts;
  });
}

export const catalogImport: CliCommand = {
  name: 'catalog:import',
  description: 'Importa o catálogo base de exercícios de um arquivo JSON (catalog:import <arquivo.json>)',
  role: 'ops',
  async run(args: string[], app: INestApplicationContext): Promise<number> {
    const path = args[0];
    if (!path) {
      console.error('Uso: catalog:import <arquivo.json>');
      return 2;
    }
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(path, 'utf8'));
    } catch {
      console.error('Não foi possível ler o arquivo como JSON.');
      return 2;
    }
    const parsed = parseCatalogFile(raw);
    if (!parsed.ok) {
      console.error('O arquivo tem problemas e nada foi gravado:');
      for (const p of parsed.problems) console.error(`  - ${p}`);
      return 2;
    }
    try {
      const r = await importCatalog(app.get(Db), parsed.file);
      console.log(`Criados: ${r.created} · Atualizados: ${r.updated} · Arquivados: ${r.archived} · Iguais: ${r.same}`);
      return 0;
    } catch (e) {
      console.error(`A importação falhou e nada foi gravado (${(e as { code?: string })?.code ?? 'erro'}).`);
      return 1;
    }
  },
};
