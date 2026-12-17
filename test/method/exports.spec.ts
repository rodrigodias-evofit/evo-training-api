import { describe, expect, expectTypeOf, it } from 'vitest';
import * as M from '../../src/method/index.js';
import type {
  AthleteContext, BlockKind, ChangeCategory, ExerciseKind, ExerciseRef, Format, FilterReason, FilterResult, GroupMode, InjuryRef, Intent,
  ItemChange, Load, LoadKind, Phase, Region, RuleInfo, Severity, ValidationResult, Violation, WeekDay, WeekItem, WeekTree,
} from '../../src/method/index.js';
import type { IntentReason } from '../../src/method/index.js';

describe('exports públicos de src/method', () => {
  it('constante de versão e tabelas', () => {
    expectTypeOf(M.METHOD_VERSION).toBeString();
    expect(M.METHOD_VERSION).toBe('method-v1');
    expectTypeOf(M.RULES).toEqualTypeOf<readonly RuleInfo[]>();
    expect(M.RULES).toHaveLength(17);
    expectTypeOf(M.INTENTS).toEqualTypeOf<readonly Intent[]>();
    expectTypeOf(M.REGIONS).toEqualTypeOf<readonly Region[]>();
    expectTypeOf(M.BLOCK_KINDS).toEqualTypeOf<readonly BlockKind[]>();
    expectTypeOf(M.LOAD_KINDS).toEqualTypeOf<readonly LoadKind[]>();
    expectTypeOf(M.FORMAT_CODES).toEqualTypeOf<Format[]>();
    expectTypeOf(M.PCT_TO_RPE).toEqualTypeOf<(pct: number) => number>();
    expect(M.RANGES.peakPct).toEqual({ min: 86, max: 92 });
  });
  it('assinaturas das funções', () => {
    expectTypeOf(M.validateWeek).parameters.toEqualTypeOf<[WeekTree, AthleteContext, { allowArchived?: boolean }?]>();
    expectTypeOf(M.validateWeek).returns.toEqualTypeOf<ValidationResult>();
    expectTypeOf(M.filterExercises).parameters.toEqualTypeOf<[ExerciseRef[], Pick<AthleteContext, 'intent' | 'injuries' | 'equipment'>]>();
    expectTypeOf(M.filterExercises).returns.toEqualTypeOf<FilterResult>();
    expectTypeOf<FilterResult>().toEqualTypeOf<{ allowed: ExerciseRef[]; removed: { code: string; reason: FilterReason }[]; manualPlanRequired: boolean }>();
    expectTypeOf(M.normalizeLoads).parameters.toEqualTypeOf<[WeekTree, Pick<AthleteContext, 'marks'>]>();
    expectTypeOf(M.normalizeLoads).returns.toEqualTypeOf<WeekTree>();
    expectTypeOf(M.allowedIntents).parameters.toEqualTypeOf<[Phase | null, boolean]>();
    expectTypeOf(M.allowedIntents).returns.toEqualTypeOf<Intent[]>();
    expectTypeOf(M.recommendedIntent).parameters.toEqualTypeOf<[Phase | null, boolean, number]>();
    expectTypeOf(M.recommendedIntent).returns.toEqualTypeOf<Intent>();
    expectTypeOf(M.nextPhase).parameters.toEqualTypeOf<[Phase | null, Intent, boolean]>();
    expectTypeOf(M.nextPhase).returns.toEqualTypeOf<Phase | null>();
    expectTypeOf(M.reasonForIntent).parameters.toEqualTypeOf<[Phase | null, Intent, boolean]>();
    expectTypeOf(M.reasonForIntent).returns.toEqualTypeOf<IntentReason>();
    expectTypeOf<IntentReason>().toEqualTypeOf<'ok' | 'INJURY_ONLY_READAPT' | 'ONLY_DELOAD_AFTER_PEAK' | 'PEAK_AFTER_PEAK' | 'NOT_ALLOWED_FROM_PHASE'>();
    expectTypeOf(M.hasActiveInjury).parameters.toEqualTypeOf<[InjuryRef[]]>();
    expectTypeOf(M.hasActiveInjury).returns.toEqualTypeOf<boolean>();
    expectTypeOf(M.diffWeeks).parameters.toEqualTypeOf<[WeekTree | null, WeekTree]>();
    expectTypeOf(M.diffWeeks).returns.toEqualTypeOf<ItemChange[]>();
    expectTypeOf(M.countByCategory).returns.toEqualTypeOf<Record<ChangeCategory, number>>();
    expectTypeOf(M.isRetestDue).parameters.toEqualTypeOf<[string, string]>();
    expectTypeOf(M.isRetestDue).returns.toEqualTypeOf<boolean>();
  });
  it('utilitários de formato, conversão, trio e vídeo', () => {
    expectTypeOf(M.formatBadge).returns.toEqualTypeOf<string>();
    expectTypeOf(M.formatPill).returns.toEqualTypeOf<string | null>();
    expectTypeOf(M.formatScheme).returns.toEqualTypeOf<string>();
    expectTypeOf(M.trioCheck).returns.toEqualTypeOf<{ ok: boolean; perAthlete: number | null }>();
    expectTypeOf(M.trioFooter).returns.toEqualTypeOf<string | null>();
    expectTypeOf(M.lbToKg).returns.toEqualTypeOf<number>();
    expectTypeOf(M.duToSu).returns.toEqualTypeOf<number>();
    expectTypeOf(M.isValidVideoQuery).returns.toEqualTypeOf<boolean>();
    expectTypeOf(M.normalizeVideoQuery).returns.toEqualTypeOf<string>();
    expectTypeOf(M.buildVideoSearchUrl).parameters.toEqualTypeOf<[string | null | undefined, string]>();
    expectTypeOf(M.DEFAULT_VIDEO_SEARCH_BASE_URL).toBeString();
    expectTypeOf(M.VIDEO_QUERY_RE).toEqualTypeOf<RegExp>();
    expect(Object.keys(M.FORMATS)).toEqual(M.FORMAT_CODES);
    expect(M.LB_TO_KG_TABLE[225]).toBe(100);
    expect(M.RUN_EQUIVALENTS[400].rowM).toBe(500);
    expect(M.RPE_PCT_TABLE).toHaveLength(4);
  });
  it('todos os nomes existem em tempo de execução', () => {
    const names = ['METHOD_VERSION', 'validateWeek', 'filterExercises', 'normalizeLoads', 'allowedIntents', 'recommendedIntent', 'nextPhase', 'reasonForIntent',
      'hasActiveInjury', 'diffWeeks', 'countByCategory', 'isRetestDue', 'RULES', 'formatBadge', 'formatPill', 'formatScheme', 'trioCheck', 'trioFooter',
      'lbToKg', 'duToSu', 'isValidVideoQuery', 'normalizeVideoQuery', 'buildVideoSearchUrl', 'DEFAULT_VIDEO_SEARCH_BASE_URL', 'VIDEO_QUERY_RE', 'FORMATS',
      'FORMAT_CODES', 'LB_TO_KG_TABLE', 'RUN_EQUIVALENTS', 'RPE_PCT_TABLE', 'RANGES', 'PCT_TO_RPE', 'INTENTS', 'REGIONS', 'BLOCK_KINDS', 'LOAD_KINDS'];
    for (const n of names) expect((M as Record<string, unknown>)[n], n).toBeDefined();
  });
  it('tipos exportados existem e têm o formato da história', () => {
    expectTypeOf<Severity>().toEqualTypeOf<'error' | 'warning'>();
    expectTypeOf<GroupMode>().toEqualTypeOf<'solo' | 'pair' | 'trio'>();
    expectTypeOf<ExerciseKind>().toEqualTypeOf<'strength' | 'gymnastics' | 'cardio' | 'accessory'>();
    expectTypeOf<WeekDay>().toEqualTypeOf<{ dayIndex: number; items: WeekItem[] }>();
    expectTypeOf<Load>().toHaveProperty('retestRecommended');
    expectTypeOf<Violation>().toHaveProperty('detail');
    expectTypeOf<ChangeCategory>().toEqualTypeOf<'up' | 'down' | 'swapped' | 'added' | 'removed' | 'same' | 'format_order'>();
  });
});
