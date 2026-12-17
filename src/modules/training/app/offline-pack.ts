import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { AccessService } from '../../access/index.js';
import { ProfileService } from '../../athletes/index.js';
import { Db } from '../../../platform/db/index.js';
import { canonicalJson } from '../../../platform/idempotency/index.js';
import { OfflinePackRegistry } from '../../../platform/sync/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { PACK_CONSENT_KINDS, type PACK_CONSENT_STATES } from '../api/pack.dto.js';
import { TrainingRepository, type PackSessionRow, type PackSetRow } from '../infra/training.repository.js';
import { PackWeekSource, type PackWeek } from './pack-week-source.js';

type PackConsentState = (typeof PACK_CONSENT_STATES)[number];
const RECENT = 5;

/** Estado da autorização no pacote: concedida em texto antigo (`stale`) vale como não concedida e nunca aparece como `granted` (L-41). */
export function packConsentState(s: { state: 'never' | 'granted' | 'declined' | 'revoked'; stale: boolean }): PackConsentState {
  if (s.state === 'granted') return s.stale ? 'stale' : 'granted';
  return s.state === 'never' ? 'none' : s.state;
}

const iso = (d: Date): string => d.toISOString();
const sessionOf = (s: PackSessionRow, sets: PackSetRow[]) => ({
  id: s.id, weekVersionId: s.week_version_id, dayIndex: s.day_index, startedAt: iso(s.started_at), finishedAt: s.finished_at ? iso(s.finished_at) : null, effortRpe: s.effort_rpe,
  sets: sets.filter((x) => x.session_id === s.id).map((x) => ({
    id: x.id, weekItemId: x.week_item_id, exerciseId: x.exercise_id, setNo: x.set_no, loadKg: x.load_kg, reps: x.reps, rpe: x.rpe, done: x.done,
    performedAt: iso(x.performed_at), receivedAt: iso(x.received_at),
  })),
});

const exercisesOf = (weeks: Array<PackWeek | null>) => {
  const seen = new Map<string, { id: string; name: string; videoQuery: string | null }>();
  for (const w of weeks) {
    for (const d of w?.days ?? []) for (const b of d.blocks) for (const i of b.items) if (!seen.has(i.exerciseId)) seen.set(i.exerciseId, { id: i.exerciseId, name: i.exerciseName, videoQuery: i.videoQuery });
  }
  return [...seen.values()];
};

export interface BuiltPack { pack: Record<string, unknown>; etag: string }

/**
 * Rota 63: tudo o que o aluno precisa para treinar sem internet. NÃO leva lesão, medida, refeição, foto, nota de sessão nem nota de dor;
 * das autorizações vai só o estado. O `ETag` é o SHA-256 do JSON canônico do pacote sem `generatedAt`.
 */
@Injectable()
export class OfflinePackBuilder {
  constructor(
    private readonly db: Db,
    private readonly repo: TrainingRepository,
    private readonly profiles: ProfileService,
    private readonly access: AccessService,
    private readonly weeks: PackWeekSource,
    private readonly registry: OfflinePackRegistry,
  ) {}

  build(actor: Actor, now: Date = new Date()): Promise<BuiltPack> {
    return this.db.transaction(async () => {
      const athleteId = actor.userId;
      const [team, name, profile, states, weeks] = [
        await this.repo.team(), await this.repo.athleteName(athleteId), await this.profiles.get(actor, 'me'), await this.access.consentStates(athleteId), await this.weeks.read(athleteId),
      ];
      const recent = await this.repo.recentSessions(athleteId, RECENT);
      const sets = await this.repo.setsOfSessions(recent.map((s) => s.id));
      const byKind = new Map(states.map((s) => [s.kind, s]));
      const consents = Object.fromEntries(PACK_CONSENT_KINDS.map((k) => [k, packConsentState(byKind.get(k) ?? { state: 'never', stale: false })]));
      const pack: Record<string, unknown> = {
        schemaVersion: 1, team, athlete: { id: athleteId, name },
        profile: { goal: profile.goal, level: profile.level, daysPerWeek: profile.daysPerWeek, minutesPerSession: profile.minutesPerSession },
        consents, weeks, exercises: exercisesOf([weeks.current, weeks.next]), recentSessions: recent.map((s) => sessionOf(s, sets)),
      };
      for (const section of this.registry.sections()) pack[section.key] = await section.build(athleteId); // antes do ETag: a seção também muda o ETag
      const etag = createHash('sha256').update(canonicalJson(pack)).digest('hex');
      return { pack: { ...pack, generatedAt: now.toISOString() }, etag };
    });
  }
}
