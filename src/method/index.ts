export { METHOD_VERSION, RANGES, PCT_TO_RPE } from './ranges.v1.js';
export { validateWeek } from './validate.js';
export { filterExercises } from './filter.js';
export type { FilterResult, FilterReason } from './filter.js';
export { normalizeLoads } from './normalize.js';
export { allowedIntents, recommendedIntent, nextPhase, reasonForIntent, hasActiveInjury } from './phases.js';
export type { IntentReason } from './phases.js';
export { diffWeeks, countByCategory } from './diff.js';
export type { ItemChange, ChangeCategory } from './diff.js';
export { isRetestDue } from './retest.js';
export { RULES } from './rules-info.js';
export { formatBadge, formatPill, FORMATS, FORMAT_CODES } from './formats.v1.js';
export { formatScheme } from './scheme-format.js';
export { trioCheck, trioFooter } from './trio.js';
export { lbToKg, duToSu, LB_TO_KG_TABLE, RUN_EQUIVALENTS, RPE_PCT_TABLE } from './conversions.v1.js';
export { isValidVideoQuery, normalizeVideoQuery, buildVideoSearchUrl, DEFAULT_VIDEO_SEARCH_BASE_URL, VIDEO_QUERY_RE } from './video-query.js';
export { pdfSafeText } from './pdf-text.js';
export { ITEM_LIMITS, itemLimitViolations, loadProblems } from './item-limits.js';
export type { ItemCountField } from './item-limits.js';
export { INTENTS, REGIONS, BLOCK_KINDS, LOAD_KINDS } from './types.js';
export type {
  Phase, Intent, BlockKind, Format, LoadKind, Region, GroupMode, ExerciseKind, ExerciseRef, Load, WeekItem, WeekDay, WeekTree,
  InjuryRef, AthleteContext, Violation, Severity, ValidationResult, RuleInfo,
} from './types.js';
