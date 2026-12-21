import { Injectable } from '@nestjs/common';
import { AiRequestService } from '../../ai/index.js';
import { ExerciseLookup } from '../infra/exercise-lookup.js';
import { WeeksRepository } from '../infra/weeks.repository.js';
import type { TreeDay, VersionRow } from '../domain/week.types.js';
import { dayDate } from './period-rules.js';
import { TreeReader, exerciseIdsOf } from './tree-reader.js';

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);

/** Monta as duas respostas da semana. A do aluno é um tipo separado: nenhum campo de revisão passa por ela (L-104). */
@Injectable()
export class WeekViews {
  constructor(
    private readonly repo: WeeksRepository,
    private readonly reader: TreeReader,
    private readonly lookup: ExerciseLookup,
    private readonly aiRequests: AiRequestService,
  ) {}

  /** Estado da geração por IA da versão (`null` quando a versão não veio da IA). */
  async generationOf(v: Pick<VersionRow, 'aiRequestId'>): Promise<{ status: 'queued' | 'running' | 'succeeded' | 'failed'; failureCode: string | null; finishedAt: string | null } | null> {
    if (!v.aiRequestId) return null;
    const s = (await this.aiRequests.statuses([v.aiRequestId])).get(v.aiRequestId);
    return s ? { status: s.status, failureCode: s.failureCode, finishedAt: iso(s.finishedAt) } : null;
  }

  async coach(v: VersionRow) {
    const days = await this.reader.read(v.versionId);
    const infos = await this.lookup.infos(exerciseIdsOf(days));
    const names = await this.repo.userNames(v.approvedBy ? [v.approvedBy] : []);
    return {
      view: 'coach' as const, versionId: v.versionId, weekId: v.weekId, athleteId: v.athleteId, startDate: v.startDate, versionNo: v.versionNo, state: v.state,
      intent: v.intent, phase: v.phase, source: v.source, startedFrom: v.startedFrom, methodVersion: v.methodVersion, revision: v.revision,
      updatedAt: v.updatedAt.toISOString(), createdBy: v.createdBy, approvedBy: v.approvedBy, approvedByName: v.approvedBy ? (names.get(v.approvedBy) ?? null) : null,
      approvedAt: iso(v.approvedAt), publishedAt: iso(v.publishedAt), deliveredAt: iso(v.deliveredAt), changeSummary: v.changeSummary, warningsAck: v.warningsAck,
      restrictionConfirmedAt: iso(v.restrictionConfirmedAt), aiRequestId: v.aiRequestId, generation: await this.generationOf(v),
      pdf: { status: 'none' as const, artifactId: null, generatedAt: null }, // o PDF é da HIST-ET-017
      pendingChangeCount: await this.reader.pendingCount(v.versionId),
      days: days.map((d) => this.day(v, d, (b) => ({
        ...b,
        items: b.items.map((i) => {
          const x = infos.get(i.exerciseId);
          return {
            id: i.id, position: i.position, exerciseId: i.exerciseId, exerciseName: x?.namePt ?? '', exerciseArchived: x?.archived ?? false, videoQuery: x?.videoQuery ?? null,
            sets: i.sets, reps: i.reps, perSide: i.perSide, durationSec: i.durationSec, restSec: i.restSec ?? null, distanceM: i.distanceM, calories: i.calories, loadKind: i.loadKind,
            loadValue: i.loadValue, rpe: i.rpe, note: i.note, origin: i.origin, change: i.change, retestRecommended: i.retestRecommended,
          };
        }),
      }))),
    };
  }

  /** Só a versão publicada chega aqui. Sem origem, revisão, fase, avisos, marca de mudança, reteste nem nomes internos. */
  async athlete(v: VersionRow) {
    if (!v.publishedAt) throw new Error('WEEK_VIEW_NOT_PUBLISHED'); // quem chama só passa versão publicada: sem data é erro de programa
    const publishedAt = v.publishedAt;
    const days = await this.reader.read(v.versionId);
    const infos = await this.lookup.infos(exerciseIdsOf(days));
    return {
      view: 'athlete' as const, versionId: v.versionId, weekId: v.weekId, startDate: v.startDate, versionNo: v.versionNo, intent: v.intent,
      publishedAt: publishedAt.toISOString(), deliveredAt: iso(v.deliveredAt), changeSummary: v.changeSummary,
      days: days.map((d) => this.day(v, d, (b) => ({
        ...b,
        items: b.items.map((i) => ({
          id: i.id, position: i.position, exerciseId: i.exerciseId, exerciseName: infos.get(i.exerciseId)?.namePt ?? '', videoQuery: infos.get(i.exerciseId)?.videoQuery ?? null,
          sets: i.sets, reps: i.reps, perSide: i.perSide, durationSec: i.durationSec, restSec: i.restSec ?? null, distanceM: i.distanceM, calories: i.calories, loadKind: i.loadKind,
          loadValue: i.loadValue, rpe: i.rpe, note: i.note,
        })),
      }))),
    };
  }

  private day<B extends TreeDay['blocks'][number], R>(v: VersionRow, d: TreeDay, mapBlock: (b: B) => R) {
    return {
      dayIndex: d.dayIndex, date: dayDate(v.startDate, d.dayIndex), title: d.title, parts: d.parts,
      blocks: d.blocks.map((b) => mapBlock(b as B)),
    };
  }
}
