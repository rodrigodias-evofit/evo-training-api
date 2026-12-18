import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import { Clock, SystemClock } from '../../platform/clock/index.js';
import { ENV, type Env } from '../../platform/config/index.js';
import { Db } from '../../platform/db/index.js';
import { JobRegistry, SweepRegistry } from '../../platform/queue/index.js';
import { AccessModule } from '../access/index.js';
import { AuditModule } from '../audit/index.js';
import { AiModule, AiRequestService, AiRequestSubjectRegistry } from '../ai/index.js';
import { AthletesModule } from '../athletes/index.js';
import { CatalogModule } from '../catalog/index.js';
import { PdfModule, PdfPayloadRegistry, PdfRequester } from '../pdf/index.js';
import { ApproveController } from './api/approve.controller.js';
import { ContentController } from './api/content.controller.js';
import { WeeksController } from './api/weeks.controller.js';
import { AiWeekWorker } from './app/ai-week.worker.js';
import { ApproveWeek } from './app/approve.js';
import { ChangeDecisions } from './app/change-decisions.js';
import { CreateWeek } from './app/create-week.js';
import { CurrentWeek } from './app/current-week.js';
import { DeleteDraft } from './app/delete-draft.js';
import { DiffWeek } from './app/diff-week.js';
import { EditContent } from './app/edit-content.js';
import { GetWeek } from './app/get-week.js';
import { HealthContext } from './app/health-context.js';
import { IntentOptions } from './app/intent-options.js';
import { ListWeeks } from './app/list-weeks.js';
import { NewVersion } from './app/new-version.js';
import { SubmitDraft } from './app/submit-draft.js';
import { TreeReader } from './app/tree-reader.js';
import { TreeWriter } from './app/tree-writer.js';
import { ValidateWeek, WeekValidator } from './app/validate-week.js';
import { VersionGuard } from './app/version-guard.js';
import { WeekAccess } from './app/week-access.js';
import { WeekMethodContext } from './app/week-method-context.js';
import { WeekSubject } from './app/week-subject.js';
import { WeekViews } from './app/week-views.js';
import { PDF_REQUESTER } from './domain/pdf-request.port.js';
import { WeekPdfProvider } from './app/pdf-payload.provider.js';
import { ApproveRepository } from './infra/approve.repository.js';
import { ExerciseLookup } from './infra/exercise-lookup.js';
import { PdfSourceRepository } from './infra/pdf-source.repository.js';
import { ReviewRepository } from './infra/review.repository.js';
import { WeeksRepository } from './infra/weeks.repository.js';
import { PersonalDataRegistry } from '../../platform/privacy/index.js';
import { WeeksPrivacyParticipant } from './app/privacy.participant.js';

/** Pedido de IA parado há mais que isto (e mais que o tempo máximo da chamada) é fechado pela varredura. */
export const staleAfterSec = (env: Pick<Env, 'AI_TIMEOUT_MS_TOTAL'>): number => Math.max(300, Math.ceil(env.AI_TIMEOUT_MS_TOTAL / 1000) + 120);

@Module({
  imports: [AccessModule, AiModule, AthletesModule, AuditModule, CatalogModule, PdfModule],
  controllers: [WeeksController, ContentController, ApproveController],
  providers: [
    WeeksPrivacyParticipant,
    { provide: Clock, useClass: SystemClock },
    WeeksRepository, ExerciseLookup, TreeReader, TreeWriter, WeekMethodContext, WeekAccess, WeekViews, VersionGuard, HealthContext, WeekSubject,
    IntentOptions, CreateWeek, ListWeeks, GetWeek, SubmitDraft, DeleteDraft, AiWeekWorker,
    // HIST-ET-014 (revisão)
    ReviewRepository, WeekValidator, ValidateWeek, EditContent, DiffWeek, ChangeDecisions,
    // HIST-ET-015: aprovação, nova versão e semana do aluno.
    ApproveRepository, ApproveWeek, NewVersion, CurrentWeek,
    // HIST-ET-017: o PDF da semana. O pedido real (`PdfRequester`) declara `statusAfterRequest: 'pending'`.
    { provide: PDF_REQUESTER, useExisting: PdfRequester }, PdfSourceRepository, WeekPdfProvider,
  ],
  exports: [PDF_REQUESTER, ApproveRepository, WeeksRepository, TreeReader, TreeWriter, WeekViews, VersionGuard, WeekMethodContext, WeekAccess, HealthContext, ExerciseLookup, WeekValidator],
})
export class WeeksModule implements OnModuleInit {
  constructor(
    private readonly personalData: PersonalDataRegistry,
    private readonly privacyParticipant: WeeksPrivacyParticipant,
    private readonly subjects: AiRequestSubjectRegistry,
    private readonly subject: WeekSubject,
    private readonly sweeps: SweepRegistry,
    private readonly jobs: JobRegistry,
    private readonly worker: AiWeekWorker,
    private readonly aiRequests: AiRequestService,
    private readonly pdfRegistry: PdfPayloadRegistry,
    private readonly pdfProvider: WeekPdfProvider,
    private readonly db: Db,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Registro por método (L-27): quem trata a fila, o varredor e o achado do pedido de IA são do módulo, mas as filas e o corredor são da plataforma. */
  onModuleInit(): void {
    this.personalData.register(this.privacyParticipant); // HIST-ET-027: participante de dados pessoais
    this.subjects.register('week', (aiRequestId) => this.subject.versionIdByAiRequest(aiRequestId));
    this.jobs.register('ai.week', (p) => this.worker.handle(p));
    this.pdfRegistry.register('week', this.pdfProvider);
    // Pedido de IA que ficou aberto (trabalhador caiu) prenderia a reserva: o varredor o fecha e devolve a reserva.
    this.sweeps.register('ai-requests', async () => {
      await this.aiRequests.releaseStale(staleAfterSec(this.env));
    });
  }
}
