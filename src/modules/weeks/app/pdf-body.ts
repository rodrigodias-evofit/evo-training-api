import type { Intent, Phase } from '../../../method/index.js';
import type { TreeBlock, TreeDay, TreeItem } from '../domain/week.types.js';

// Corpo do contrato `pdf-render.v1` para a semana (HIST-ET-017). Função pura: sem banco, sem rede, sem relógio.
// Nada de lesão, medida, refeição, foto ou autorização entra aqui, e as notas do treino (`note`) ficam fora (L-107).

export const KIND_LABEL: Record<string, string> = {
  warmup: 'Aquecimento', core: 'Core', skill: 'Técnica', strength: 'Força', metcon: 'Condicionamento', accessory: 'Acessório', cooldown: 'Volta à calma', recovery: 'Recuperação',
};
export const FORMAT_LABEL: Record<string, string> = {
  amrap: 'AMRAP', emom: 'EMOM', for_time: 'For time', ladder_21_15_9: '21-15-9', chipper: 'Chipper', n_rounds: 'Rounds', death_by: 'Death by', intervals: 'Intervalos', tabata: 'Tabata', engine: 'Engine',
};
/** O PDF circula e não pode sugerir lesão (L-51): `readaptacao` aparece como "Retorno gradual". Dentro do sistema o nome não muda. */
export const INTENT_LABEL: Record<Intent, string> = {
  progredir: 'Progredir', pico: 'Pico', segurar: 'Segurar', progredir_carga_volume: 'Progredir carga e volume', deload: 'Alívio (deload)', readaptacao: 'Retorno gradual', renovar: 'Renovar',
};
export const PHASE_LABEL: Record<Phase, string> = {
  readaptacao: 'Retorno gradual', base: 'Base', progressao: 'Progressão', pico: 'Pico', deload: 'Alívio (deload)', recomeco: 'Recomeço',
};

const VIDEO_QUERY_RE = /^[a-z0-9 ]{3,80} execucao$/;
const cut = (s: string, n: number): string => (s.length > n ? s.slice(0, n) : s);
/** Tira emoji, ideograma e caractere de controle (L-100) e junta os espaços. */
export const clean = (s: string): string => s.replace(/[\p{Extended_Pictographic}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim();
const text = (s: string | null | undefined, max: number, fallback: string): string => cut(clean(s ?? ''), max).trim() || fallback;
const optional = (s: string | null | undefined, max: number): string | null => cut(clean(s ?? ''), max).trim() || null;

/** `Aluno_Exemplo_Sem_3.pdf`: sem acento, só [A-Za-z0-9], palavras unidas por `_`, nome com no máximo 60 caracteres. */
export function pdfFileName(athleteName: string, weekNo: number): string {
  const plain = athleteName.normalize('NFD').replace(/\p{M}/gu, '').replace(/[^A-Za-z0-9 ]/g, ' ');
  const name = cut(plain.split(/\s+/).filter(Boolean).join('_'), 60).replace(/_+$/, '') || 'Aluno';
  return `${name}_Sem_${weekNo}.pdf`;
}

const pad = (n: number): string => String(n).padStart(2, '0');
/** `dd/MM` de uma data AAAA-MM-DD mais `plusDays` dias (aritmética de calendário, sem fuso). */
export function shortDate(iso: string, plusDays = 0): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + plusDays);
  return `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}`;
}
export const longDate = (iso: string): string => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

export const loadText = (i: Pick<TreeItem, 'loadKind' | 'loadValue'>): string | null => {
  if (i.loadValue === null) return null;
  if (i.loadKind === 'pct_1rm') return `${i.loadValue}% do 1RM`;
  if (i.loadKind === 'rpe') return `RPE ${i.loadValue}`;
  if (i.loadKind === 'kg') return `${i.loadValue} kg`;
  return null;
};
export function schemeOf(i: TreeItem): string | null {
  const parts = [
    i.sets && i.reps ? `${i.sets}x${i.reps}${i.perSide ? ' por lado' : ''}` : null,
    i.durationSec ? `${i.durationSec} s` : null, i.distanceM ? `${i.distanceM} m` : null, i.calories ? `${i.calories} cal` : null, loadText(i),
  ].filter(Boolean).join(' · ');
  if (!parts) return null;
  return parts.length > 80 ? `${parts.slice(0, 79)}…` : parts; // o contrato aceita 80; nunca provoca 422 por tamanho
}

export interface PdfBodyInput {
  requestId: string;
  videoBaseUrl: string;
  weekNo: number;
  startDate: string; // AAAA-MM-DD
  athleteName: string;
  team: { name: string; accentHex: string | null };
  intent: Intent;
  phase: Phase;
  changeSummary: string | null;
  days: TreeDay[];
  /** Nome e consulta de vídeo do catálogo, por id de exercício. */
  exercises: ReadonlyMap<string, { namePt: string; videoQuery: string }>;
  /** Marcas de 1RM vigentes: id do exercício -> kg e data AAAA-MM-DD. */
  marks: ReadonlyMap<string, { kg: number; measuredOn: string }>;
}

const rowOf = (i: TreeItem, ex: PdfBodyInput['exercises']) => {
  const info = ex.get(i.exerciseId);
  const q = info && VIDEO_QUERY_RE.test(info.videoQuery) ? info.videoQuery : null;
  // `cond` sai nulo: a nota do item é texto livre e pode citar saúde (L-107).
  return { label: null, name: text(info?.namePt, 200, 'Exercício'), scheme: schemeOf(i), cond: null, video_query: q };
};
const blockOf = (b: TreeBlock, ex: PdfBodyInput['exercises']) => {
  const tag = KIND_LABEL[b.kind] ?? b.kind;
  const minutes = b.formatParams.minutes;
  const badge = b.format ? `${FORMAT_LABEL[b.format] ?? b.format}${minutes ? ` ${minutes} min` : ''}` : null;
  return {
    tag: text(tag, 80, 'Bloco'), name: text(b.title ?? tag, 80, text(tag, 80, 'Bloco')), badge: badge ? cut(badge, 40) : null,
    description: optional(b.description, 200), warmup: b.kind === 'warmup', rows: b.items.slice(0, 30).map((i) => rowOf(i, ex)),
  };
};

/** Dias sem bloco não entram: o contrato exige ao menos um bloco por página. */
export function buildPdfBody(i: PdfBodyInput) {
  const days = i.days.filter((d) => d.blocks.length > 0).map((d) => {
    const pages = ([1, 2] as const).filter((p) => p <= d.parts).map((part) => ({
      part_label: d.parts > 1 ? `Parte ${part}` : null,
      blocks: d.blocks.filter((b) => b.part === part).slice(0, 8).map((b) => blockOf(b, i.exercises)),
    })).filter((p) => p.blocks.length > 0);
    return { label: `Dia ${d.dayIndex}`, title: text(d.title ?? `Treino ${d.dayIndex}`, 80, `Treino ${d.dayIndex}`), note: null, pages };
  }).filter((d) => d.pages.length > 0);
  const rowsWithLink = days.flatMap((d) => d.pages.flatMap((p) => p.blocks.flatMap((b) => b.rows))).filter((r) => r.video_query !== null).length;
  const pctExercises = new Set(i.days.flatMap((d) => d.blocks.flatMap((b) => b.items.filter((x) => x.loadKind === 'pct_1rm').map((x) => x.exerciseId))));
  const reference = [...pctExercises].flatMap((id) => {
    const m = i.marks.get(id);
    return m ? [[text(i.exercises.get(id)?.namePt, 80, 'Exercício'), String(m.kg), longDate(m.measuredOn)]] : [];
  }).sort((a, b) => a[0]!.localeCompare(b[0]!, 'pt-BR')).slice(0, 30);
  const changes = (i.changeSummary ?? '').split('\n').map((l) => cut(clean(l), 200).trim()).filter(Boolean).slice(0, 6);
  return {
    schema_version: 1 as const,
    request_id: i.requestId,
    kind: 'week' as const,
    locale: 'pt-BR' as const,
    file_name: pdfFileName(i.athleteName, i.weekNo),
    video_base_url: i.videoBaseUrl,
    expected: { pages: 2 + days.reduce((n, d) => n + d.pages.length, 0) + 2, links: rowsWithLink },
    theme: { team_name: text(i.team.name, 80, 'Equipe'), accent_hex: i.team.accentHex },
    cover: { kicker: `Semana ${i.weekNo}`, title: 'Plano de treino', athlete_name: text(i.athleteName, 80, 'Aluno'), period_label: `${shortDate(i.startDate)} a ${shortDate(i.startDate, 6)}` },
    index_page: {
      summary: INTENT_LABEL[i.intent], cards: [{ title: 'Fase', text: PHASE_LABEL[i.phase] }, { title: 'Dias', text: `${days.length} dias de treino` }], changes,
    },
    days,
    reference_page: { title: 'Cargas de referência', subtitle: null, columns: ['Exercício', 'Marca (kg)', 'Data'], rows: reference },
    tracking_page: { title: 'Acompanhamento da semana', subhead: null, lines: 12 },
  };
}
export type PdfBody = ReturnType<typeof buildPdfBody>;
