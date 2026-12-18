import { isValidVideoQuery } from '../../../method/index.js';
import { EXERCISE_NAME_RE, nameKey } from '../../../platform/text/index.js';
import { SLUG_RE } from './slug.js';

export type ExerciseKind = 'strength' | 'gymnastics' | 'cardio' | 'accessory';
export const EXERCISE_KINDS: readonly ExerciseKind[] = ['strength', 'gymnastics', 'cardio', 'accessory'];
/** Regiões que um exercício pode carregar (L-30). `other` só existe em lesão. */
export const EXERCISE_REGIONS = ['neck', 'shoulder', 'elbow_wrist', 'upper_back', 'lower_back', 'hip', 'knee', 'ankle_foot'] as const;
/** Os mesmos códigos da migração 0009 (o teste catalog-seed confere contra as linhas do banco). */
export const KNOWN_PATTERNS: readonly string[] = [
  'squat', 'hinge', 'lunge', 'push_h', 'push_v', 'pull_h', 'pull_v', 'carry', 'core', 'olympic', 'jump', 'run', 'row', 'bike', 'rope', 'other',
];
export const KNOWN_EQUIPMENT: readonly string[] = [
  'barbell', 'plates', 'rack', 'bench', 'pullup_bar', 'dumbbell', 'kettlebell', 'bike', 'rower', 'jump_rope', 'box', 'wall_ball', 'sled', 'rings',
  'medicine_ball', 'band', 'treadmill',
];

export interface CatalogItem {
  slug: string;
  namePt: string;
  pattern: string;
  kind: ExerciseKind;
  videoQuery: string;
  isTechnique: boolean;
  highImpact: boolean;
  stressRegions: string[];
  equipment: string[];
  substitute: string | null;
  archived?: boolean;
}
export interface CatalogFile {
  version: 1;
  exercises: CatalogItem[];
}
export type ParseResult = { ok: true; file: CatalogFile } | { ok: false; problems: string[] };

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const strList = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');

/** Confere o arquivo do catálogo base inteiro e devolve todos os problemas de uma vez (nada é gravado se houver algum). */
export function parseCatalogFile(raw: unknown): ParseResult {
  const problems: string[] = [];
  if (!isObj(raw) || raw.version !== 1 || !Array.isArray(raw.exercises)) {
    return { ok: false, problems: ['O arquivo precisa ter "version": 1 e a lista "exercises".'] };
  }
  const items: CatalogItem[] = [];
  const slugs = new Set<string>();
  const keys = new Set<string>();
  raw.exercises.forEach((entry: unknown, i: number) => {
    const where = isObj(entry) && typeof entry.slug === 'string' ? `exercício "${entry.slug}"` : `item ${i + 1}`;
    const bad = (msg: string) => problems.push(`${where}: ${msg}`);
    if (!isObj(entry)) return bad('não é um objeto.');
    const { slug, namePt, pattern, kind, videoQuery, isTechnique, highImpact, stressRegions, equipment, substitute, archived } = entry;
    let shapeOk = true;
    const need = (cond: boolean, msg: string) => { if (!cond) { bad(msg); shapeOk = false; } };
    need(typeof slug === 'string' && SLUG_RE.test(slug), 'slug fora do formato.');
    need(typeof namePt === 'string' && namePt.trim().length >= 1 && namePt.length <= 80, 'nome com 1 a 80 caracteres.');
    need(typeof namePt !== 'string' || EXERCISE_NAME_RE.test(namePt), 'nome só com letras, números, espaço e . , ; : ! ? ( ) \' / -.');
    need(typeof pattern === 'string' && KNOWN_PATTERNS.includes(pattern), 'padrão de movimento desconhecido.');
    need(typeof kind === 'string' && (EXERCISE_KINDS as readonly string[]).includes(kind), 'tipo desconhecido.');
    need(typeof videoQuery === 'string' && isValidVideoQuery(videoQuery), 'consulta de vídeo fora da regra.');
    need(typeof isTechnique === 'boolean', 'isTechnique precisa ser verdadeiro ou falso.');
    need(typeof highImpact === 'boolean', 'highImpact precisa ser verdadeiro ou falso.');
    need(strList(stressRegions), 'stressRegions precisa ser uma lista de textos.');
    need(strList(equipment), 'equipment precisa ser uma lista de textos.');
    need(substitute === null || typeof substitute === 'string', 'substitute precisa ser um slug ou null.');
    need(archived === undefined || typeof archived === 'boolean', 'archived precisa ser verdadeiro ou falso.');
    if (!shapeOk) return;
    const it = entry as unknown as CatalogItem;
    if (slugs.has(it.slug)) bad('slug repetido.');
    slugs.add(it.slug);
    const key = nameKey(it.namePt);
    if (keys.has(key)) bad('nome repetido (mesma chave de comparação).');
    keys.add(key);
    if (it.stressRegions.length < 1 || it.stressRegions.length > EXERCISE_REGIONS.length) bad('stressRegions precisa ter de 1 a 8 regiões.');
    if (it.stressRegions.some((r) => !(EXERCISE_REGIONS as readonly string[]).includes(r))) bad('região desconhecida em stressRegions.');
    if (new Set(it.stressRegions).size !== it.stressRegions.length) bad('região repetida em stressRegions.');
    if (it.equipment.some((q) => !KNOWN_EQUIPMENT.includes(q))) bad('equipamento desconhecido.');
    if (new Set(it.equipment).size !== it.equipment.length) bad('equipamento repetido.');
    items.push(it);
  });
  const bySlug = new Map(items.map((e) => [e.slug, e]));
  for (const e of items) {
    if (e.equipment.length === 0) {
      if (e.substitute !== null) problems.push(`exercício "${e.slug}": sem equipamento, o substituto precisa ser null.`);
      continue;
    }
    if (e.substitute === null) { problems.push(`exercício "${e.slug}": com equipamento, falta o substituto.`); continue; }
    const sub = bySlug.get(e.substitute);
    if (e.substitute === e.slug) problems.push(`exercício "${e.slug}": o substituto é o próprio exercício.`);
    else if (!sub) problems.push(`exercício "${e.slug}": o substituto "${e.substitute}" não está no arquivo.`);
    else if (sub.equipment.includes(e.equipment[0]!)) problems.push(`exercício "${e.slug}": o substituto "${e.substitute}" exige o equipamento que falta (${e.equipment[0]}).`);
  }
  return problems.length ? { ok: false, problems } : { ok: true, file: { version: 1, exercises: items } };
}
