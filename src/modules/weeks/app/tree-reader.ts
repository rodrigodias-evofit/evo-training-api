import { Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';
import type { TreeBlock, TreeDay, TreeItem, StoredLoadKind } from '../domain/week.types.js';

interface Row {
  day_index: number; day_title: string | null; parts: 1 | 2;
  block_id: string | null; part: 1 | 2 | null; block_pos: number | null; kind: string | null; block_title: string | null; format: string | null;
  format_params: Record<string, number | null> | null; description: string | null;
  item_id: string | null; item_pos: number | null; exercise_id: string | null; sets: number | null; reps: number | null; per_side: boolean | null;
  duration_sec: number | null; rest_sec: number | null; distance_m: number | null; calories: number | null; load_kind: StoredLoadKind | null; load_value: number | null; rpe: number | null;
  note: string | null; origin: 'ai' | 'coach' | null; change_field: 'pct_1rm' | 'rpe' | null; change_from: number | null; change_to: number | null;
  change_state: 'pending' | 'confirmed' | 'reverted' | null; retest_recommended: boolean | null;
}

/** Lê a árvore de uma versão (dias, blocos, itens), na ordem de exibição. Os números decimais voltam como `number`. */
@Injectable()
export class TreeReader {
  constructor(private readonly db: Db) {}

  async read(versionId: string): Promise<TreeDay[]> {
    const rows = await this.db.client().$queryRaw<Row[]>`
      SELECT d.day_index, d.title AS day_title, d.parts,
             b.id AS block_id, b.part, b.position AS block_pos, b.kind, b.title AS block_title, b.format, b.format_params, b.description,
             i.id AS item_id, i.position AS item_pos, i.exercise_id, i.sets, i.reps, i.per_side, i.duration_sec, i.rest_sec, i.distance_m, i.calories, i.load_kind,
             i.load_value::float8 AS load_value, i.rpe::float8 AS rpe, i.note, i.origin, i.change_field, i.change_from::float8 AS change_from,
             i.change_to::float8 AS change_to, i.change_state, i.retest_recommended
      FROM week_days d
      LEFT JOIN week_blocks b ON b.day_id = d.id
      LEFT JOIN week_items i ON i.block_id = b.id
      WHERE d.version_id = ${versionId}::uuid
      ORDER BY d.day_index, b.part, b.position, i.position`;
    const days: TreeDay[] = [];
    let day: TreeDay | undefined;
    let block: TreeBlock | undefined;
    for (const r of rows) {
      if (!day || day.dayIndex !== r.day_index) {
        day = { dayIndex: r.day_index, title: r.day_title, parts: r.parts, blocks: [] };
        days.push(day);
        block = undefined;
      }
      if (r.block_id === null) continue;
      if (!block || block.id !== r.block_id) {
        block = {
          id: r.block_id, part: r.part!, position: r.block_pos!, kind: r.kind!, title: r.block_title, format: r.format,
          formatParams: r.format_params ?? {}, description: r.description, items: [],
        };
        day.blocks.push(block);
      }
      if (r.item_id === null) continue;
      const item: TreeItem = {
        id: r.item_id, position: r.item_pos!, exerciseId: r.exercise_id!, sets: r.sets, reps: r.reps, perSide: r.per_side!, durationSec: r.duration_sec, restSec: r.rest_sec,
        distanceM: r.distance_m, calories: r.calories, loadKind: r.load_kind!, loadValue: r.load_value, rpe: r.rpe, note: r.note, origin: r.origin!,
        change: r.change_state && r.change_field ? { field: r.change_field, from: r.change_from!, to: r.change_to!, state: r.change_state } : null,
        retestRecommended: r.retest_recommended!,
      };
      block.items.push(item);
    }
    return days;
  }

  /** Itens com mudança ainda sem decisão. */
  async pendingCount(versionId: string): Promise<number> {
    const r = await this.db.client().$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS n FROM week_items i
      JOIN week_blocks b ON b.id = i.block_id JOIN week_days d ON d.id = b.day_id
      WHERE d.version_id = ${versionId}::uuid AND i.change_state = 'pending'`;
    return r[0]?.n ?? 0;
  }
}

export const exerciseIdsOf = (days: TreeDay[]): string[] => [...new Set(days.flatMap((d) => d.blocks.flatMap((b) => b.items.map((i) => i.exerciseId))))];
