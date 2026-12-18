export { WeeksModule, staleAfterSec } from './weeks.module.js';
export { WeeksRepository } from './infra/weeks.repository.js';
export { TreeReader } from './app/tree-reader.js';
export { TreeWriter } from './app/tree-writer.js';
export { WeekViews } from './app/week-views.js';
export { VersionGuard } from './app/version-guard.js';
export { WeekMethodContext, toMethodTree } from './app/week-method-context.js';
export type { VersionRow, TreeDay, TreeBlock, TreeItem, NewDay, NewBlock, NewItem } from './domain/week.types.js';
export { WeekValidator, type ValidationDto } from './app/validate-week.js';
export { buildChangeSummary, type Counts, type DiffItem } from './app/summary.js';
export { PDF_REQUESTER } from './domain/pdf-request.port.js';
export type { PdfRequestPort, WeekApprovedEvent } from './domain/pdf-request.port.js';
export { athleteWeekSchema } from './api/approve.dto.js';
export { ApproveRepository } from './infra/approve.repository.js'; // consultas da semana publicada, usadas também pelo pacote sem internet (L-116)
export { WeeksPrivacyParticipant } from './app/privacy.participant.js';
