import { Inject, Injectable } from '@nestjs/common';
import { ENV, type Env } from '../../../platform/config/index.js';
import { Db } from '../../../platform/db/index.js';
import { NotFoundError } from '../../../platform/errors/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { MarksService } from '../../athletes/index.js';
import { PdfArtifactsQuery, PdfPermanentError, type PdfSourceProvider, type PdfSubjectAccess } from '../../pdf/index.js';
import { ExerciseLookup } from '../infra/exercise-lookup.js';
import { PdfSourceRepository } from '../infra/pdf-source.repository.js';
import { WeeksRepository } from '../infra/weeks.repository.js';
import { buildPdfBody } from './pdf-body.js';
import { TreeReader, exerciseIdsOf } from './tree-reader.js';
import { WeekAccess } from './week-access.js';

const coachActor = (userId: string): Actor => ({ userId, sessionId: 'job', roles: { admin: false, coach: true, athlete: false } });

/**
 * Provedor do corpo do PDF da semana (registrado em `PdfPayloadRegistry` por `WeeksModule`). Nunca lê lesão, medida, refeição, foto nem autorização.
 * `build` roda dentro da transação da fase 1 do trabalho `pdf.render`: só banco, sem rede.
 */
@Injectable()
export class WeekPdfProvider implements PdfSourceProvider {
  constructor(
    private readonly db: Db,
    private readonly query: PdfArtifactsQuery,
    private readonly repo: WeeksRepository,
    private readonly source: PdfSourceRepository,
    private readonly reader: TreeReader,
    private readonly lookup: ExerciseLookup,
    private readonly access: WeekAccess,
    private readonly marks: MarksService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async build(i: { tenantId: string; artifactId: string; requestId: string }): Promise<{ body: unknown; fileName: string }> {
    const { weekVersionId } = await this.query.subjectOf(i.artifactId);
    const v = weekVersionId ? await this.repo.find(weekVersionId) : null;
    if (!v) throw new PdfPermanentError('versão da semana não encontrada'); // repetir não resolve
    // As marcas de 1RM passam pelo AccessGate com o treinador do vínculo ativo de hoje, não com `weeks.coach_id` (quem criou a semana):
    // o aluno pode ter trocado de treinador, e quem aprovou ou pediu o PDF é o treinador atual. Sem vínculo ativo, repetir não resolve.
    const coachId = await this.source.activeCoach(v.athleteId);
    if (!coachId) throw new PdfPermanentError('aluno sem treinador vinculado');
    const days = await this.reader.read(v.versionId);
    const ids = exerciseIdsOf(days);
    const [infos, people, team, weekNo, grant] = await Promise.all([
      this.lookup.infos(ids), this.repo.identities([v.athleteId]), this.source.team(), this.source.weekNumber(v.athleteId, v.startDate),
      this.access.forAthlete(coachActor(coachId), v.athleteId, 'week.read'),
    ]);
    const [kg, dates] = await Promise.all([this.marks.currentMarks(grant), this.marks.currentMarkDates(grant)]);
    const body = buildPdfBody({
      requestId: i.requestId, videoBaseUrl: this.env.VIDEO_SEARCH_BASE_URL, weekNo, startDate: v.startDate, athleteName: people[0]?.name ?? 'Aluno', team,
      intent: v.intent, phase: v.phase, changeSummary: v.changeSummary, days,
      exercises: new Map([...infos].map(([id, x]) => [id, { namePt: x.namePt, videoQuery: x.videoQuery }])),
      marks: new Map(Object.entries(kg).flatMap(([id, n]) => (dates[id] ? [[id, { kg: n, measuredOn: dates[id]! }] as const] : []))),
    });
    if (body.days.length === 0) throw new PdfPermanentError('semana sem dia com bloco'); // o contrato exige ao menos um dia
    return { body, fileName: body.file_name };
  }

  async onReady(i: { tenantId: string; artifactId: string }): Promise<void> {
    const { weekVersionId } = await this.query.subjectOf(i.artifactId);
    if (weekVersionId) await this.source.markDelivered(weekVersionId);
  }

  /** Aluno: só o dono, e só a versão publicada. Treinador: só com vínculo ativo. Os dois negam com 404. */
  async authorize(actor: Actor, versionId: string): Promise<PdfSubjectAccess> {
    return this.db.transaction(async () => {
      const v = await this.repo.find(versionId);
      if (!v) throw new NotFoundError();
      if (actor.roles.athlete && v.athleteId === actor.userId) {
        if (v.state !== 'published') throw new NotFoundError();
        return { viewer: 'athlete' as const, state: v.state, deliveredAt: v.deliveredAt };
      }
      await this.access.forVersionOf(actor, v.athleteId, 'week.read');
      return { viewer: 'coach' as const, state: v.state, deliveredAt: v.deliveredAt };
    });
  }
}
