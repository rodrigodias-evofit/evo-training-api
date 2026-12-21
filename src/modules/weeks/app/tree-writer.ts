import { Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';
import type { NewBlock, NewDay, NewItem, TreeDay } from '../domain/week.types.js';
import { TreeReader } from './tree-reader.js';

/** Grava a árvore de uma versão. Roda na transação atual; o chamador já travou a versão. */
@Injectable()
export class TreeWriter {
  constructor(
    private readonly db: Db,
    private readonly reader: TreeReader,
  ) {}

  /** Apaga os dias da versão (blocos e itens saem em cascata) e grava a árvore nova na ordem recebida. */
  async replaceTree(tenantId: string, versionId: string, days: NewDay[]): Promise<void> {
    await this.db.client().$executeRaw`DELETE FROM week_days WHERE version_id = ${versionId}::uuid`;
    await this.insertTree(tenantId, versionId, days);
  }

  async insertTree(tenantId: string, versionId: string, days: NewDay[]): Promise<void> {
    const tx = this.db.client();
    for (const d of days) {
      const day = await tx.$queryRaw<{ id: string }[]>`
        INSERT INTO week_days (tenant_id, version_id, day_index, title, parts) VALUES (${tenantId}::uuid, ${versionId}::uuid, ${d.dayIndex}::smallint, ${d.title}, ${d.parts}::smallint)
        RETURNING id`;
      const perPart = new Map<number, number>();
      for (const b of d.blocks) {
        const position = perPart.get(b.part) ?? 0;
        perPart.set(b.part, position + 1);
        const blockId = await this.insertBlock(tenantId, day[0]!.id, b, position);
        let pos = 0;
        for (const it of b.items) await this.insertItem(tenantId, blockId, it, pos++);
      }
    }
  }

  private async insertBlock(tenantId: string, dayId: string, b: NewBlock, position: number): Promise<string> {
    const r = await this.db.client().$queryRaw<{ id: string }[]>`
      INSERT INTO week_blocks (tenant_id, day_id, part, position, kind, title, format, format_params, description)
      VALUES (${tenantId}::uuid, ${dayId}::uuid, ${b.part}::smallint, ${position}::smallint, ${b.kind}, ${b.title}, ${b.format}, ${JSON.stringify(b.formatParams)}::jsonb, ${b.description})
      RETURNING id`;
    return r[0]!.id;
  }

  private async insertItem(tenantId: string, blockId: string, it: NewItem, position: number): Promise<void> {
    await this.db.client().$executeRaw`
      INSERT INTO week_items (tenant_id, block_id, position, exercise_id, sets, reps, per_side, duration_sec, rest_sec, distance_m, calories, load_kind, load_value, rpe, note,
                              origin, change_field, change_from, change_to, change_state, retest_recommended)
      VALUES (${tenantId}::uuid, ${blockId}::uuid, ${position}::smallint, ${it.exerciseId}::uuid, ${it.sets}::smallint, ${it.reps}::smallint, ${it.perSide},
              ${it.durationSec}::int, ${it.restSec ?? null}::int, ${it.distanceM}::int, ${it.calories}::int, ${it.loadKind}, ${it.loadValue}::numeric, ${it.rpe}::numeric, ${it.note},
              ${it.origin}, ${it.change?.field ?? null}, ${it.change?.from ?? null}::numeric, ${it.change?.to ?? null}::numeric, ${it.change?.state ?? null},
              ${it.retestRecommended})`;
  }

  /** Copia a árvore de uma versão para outra: os itens viram do treinador e sem marca de mudança. */
  async copyTree(tenantId: string, fromVersionId: string, toVersionId: string): Promise<void> {
    await this.insertTree(tenantId, toVersionId, asCopy(await this.reader.read(fromVersionId)));
  }
}

/** Árvore lida para árvore a gravar, como cópia do treinador. */
export function asCopy(days: TreeDay[]): NewDay[] {
  return days.map((d) => ({
    dayIndex: d.dayIndex, title: d.title, parts: d.parts,
    blocks: d.blocks.map((b) => ({
      part: b.part, kind: b.kind, title: b.title, format: b.format, formatParams: b.formatParams, description: b.description,
      items: b.items.map((i): NewItem => ({
        exerciseId: i.exerciseId, sets: i.sets, reps: i.reps, perSide: i.perSide, durationSec: i.durationSec, restSec: i.restSec ?? null, distanceM: i.distanceM, calories: i.calories,
        loadKind: i.loadKind, loadValue: i.loadValue, rpe: i.rpe, note: i.note, origin: 'coach', change: null, retestRecommended: i.retestRecommended,
      })),
    })),
  }));
}
