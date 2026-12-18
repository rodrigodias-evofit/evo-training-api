import { Inject, Injectable } from '@nestjs/common';
import { formatBadge, isValidVideoQuery, pdfSafeText } from '../../../method/index.js';
import { ENV, type Env } from '../../../platform/config/index.js';
import { Db } from '../../../platform/db/index.js';
import { wodPdfTexts } from '../../../platform/errors/messages.pt-BR.js';
import { NotFoundError } from '../../../platform/errors/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { PdfArtifactsQuery, PdfPermanentError, wodBodySchema, type PdfSourceProvider, type PdfSubjectAccess, type WodBody } from '../../pdf/index.js';
import type { WodDto, WodMovementDto } from '../domain/wod.types.js';
import { WodPdfSourceRepository } from '../infra/wod-pdf-source.repository.js';
import { WodRepository } from '../infra/wod.repository.js';
import { WodQueryService } from './wod-query.service.js';

// Corpo do PDF do WOD (contrato pdf-render.v1, ramo `wod`). Sem nome, e-mail, id ou resultado de aluno, e sem as observações (`notes`, L-107).

const cut = (s: string, n: number): string => (s.length > n ? s.slice(0, n) : s);
const text = (s: string | null | undefined, max: number, fallback: string): string => cut(pdfSafeText(s ?? ''), max).trim() || fallback;
const optional = (s: string | null | undefined, max: number): string | null => cut(pdfSafeText(s ?? ''), max).trim() || null;

/** Selo do formato pelo motor (L-107). Parâmetro faltando (não acontece com WOD publicado) cai no código do formato. */
export function wodBadge(w: Pick<WodDto, 'format' | 'formatParams'>): string {
  const params = Object.fromEntries(Object.entries(w.formatParams).filter((e): e is [string, number] => e[1] !== null));
  try {
    return formatBadge(w.format, params);
  } catch {
    return w.format;
  }
}

/** `Cap 15 min`, ou `Cap 12:30` quando os segundos não fecham o minuto. */
export const timeCap = (s: number | null): string | null =>
  s === null ? null : s % 60 === 0 ? `Cap ${s / 60} min` : `Cap ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

export const scheme = (m: WodMovementDto): string =>
  [m.reps !== null ? `${m.reps} reps` : null, m.durationSec !== null ? `${m.durationSec} s` : null, m.distanceM !== null ? `${m.distanceM} m` : null,
    m.calories !== null ? `${m.calories} cal` : null, m.rxText ? pdfSafeText(m.rxText) : null].filter(Boolean).join(' · ');

const scaled = (m: WodMovementDto): string | null => {
  const parts = [m.scaledExerciseName, m.scaledText].map((x) => optional(x, 200)).filter((x): x is string => x !== null);
  return parts.length > 0 ? cut(`${wodPdfTexts.scaledPrefix} ${parts.join(' ')}`, 200) : null;
};

/** `WOD_Treino_Exemplo.pdf`: título sem acento, só [A-Za-z0-9_], espaço vira `_`, nome cortado em 60. */
export function wodFileName(title: string): string {
  const plain = title.normalize('NFD').replace(/\p{M}/gu, '').replace(/[^A-Za-z0-9 ]/g, ' ');
  const name = cut(`${wodPdfTexts.filePrefix}_${plain.split(/\s+/).filter(Boolean).join('_')}`, 60).replace(/_+$/, '');
  return `${name}.pdf`;
}

export interface WodPdfInput {
  requestId: string;
  videoBaseUrl: string;
  team: { name: string; accentHex: string | null };
  wod: WodDto;
}

/** Função pura: sem banco, sem rede, sem relógio. `expected.links` conta só as linhas com `video_query`. */
export function buildWodPdfBody(i: WodPdfInput): WodBody {
  const blocks = i.wod.blocks.map((b) => ({
    name: optional(b.title, 200),
    description: optional(b.description, 200),
    rows: b.movements.map((m) => ({
      name: text(m.exerciseName, 200, wodPdfTexts.exerciseFallback),
      scheme: text(scheme(m), 200, wodPdfTexts.schemeFallback),
      video_query: m.videoQuery && isValidVideoQuery(m.videoQuery) ? m.videoQuery : null, // consulta ausente ou fora do padrão: linha sem link
      kind: m.reps === null ? ('cond' as const) : ('reps' as const),
      scaled: scaled(m),
    })),
  }));
  const links = blocks.flatMap((b) => b.rows).filter((r) => r.video_query !== null).length;
  return {
    schema_version: 1,
    request_id: i.requestId,
    kind: 'wod',
    locale: 'pt-BR',
    file_name: wodFileName(i.wod.title),
    video_base_url: i.videoBaseUrl,
    expected: { pages: 1, links },
    theme: { team_name: text(i.team.name, 80, wodPdfTexts.teamFallback), accent_hex: i.team.accentHex },
    wod: {
      title: text(i.wod.title, 200, wodPdfTexts.titleFallback),
      format_badge: cut(pdfSafeText(wodBadge(i.wod)), 200),
      time_cap: timeCap(i.wod.timeCapSec),
      modality: wodPdfTexts.modality[i.wod.modality],
      blocks,
      footer_split: i.wod.footerSplit === null ? null : cut(pdfSafeText(i.wod.footerSplit), 1300) || null,
    },
  };
}

/**
 * Provedor `wod` do `PdfPayloadRegistry` (o módulo `pdf` não importa `wods`: `WodsModule` se registra).
 * `build` roda dentro da transação da fase 1 do trabalho `pdf.render`: só banco, sem rede.
 */
@Injectable()
export class WodPdfProvider implements PdfSourceProvider {
  constructor(
    private readonly db: Db,
    private readonly artifacts: PdfArtifactsQuery,
    private readonly query: WodQueryService,
    private readonly wods: WodRepository,
    private readonly source: WodPdfSourceRepository,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async build(i: { tenantId: string; artifactId: string; requestId: string }): Promise<{ body: unknown; fileName: string }> {
    const { wodId } = await this.artifacts.subjectOf(i.artifactId);
    const wod = wodId ? await this.query.getForRender(wodId) : null;
    if (!wod) throw new PdfPermanentError('WOD não encontrado'); // repetir não resolve
    const body = buildWodPdfBody({ requestId: i.requestId, videoBaseUrl: this.env.VIDEO_SEARCH_BASE_URL, team: await this.source.team(), wod });
    if (!wodBodySchema.safeParse(body).success) throw new PdfPermanentError('corpo do WOD fora do contrato'); // nunca a mensagem do Zod: pode trazer texto
    return { body, fileName: body.file_name };
  }

  /** O WOD não marca entrega: nada a fazer quando o PDF fica pronto. */
  async onReady(): Promise<void> {}

  /**
   * Rota 81. Treinador: qualquer WOD publicado da equipe. Aluno: só o WOD publicado e visível a ele.
   * Inexistente, rascunho, arquivado, de outra turma ou de outra equipe: 404, com o mesmo corpo.
   */
  authorize(actor: Actor, wodId: string): Promise<PdfSubjectAccess> {
    return this.db.transaction(async () => {
      if (actor.roles.coach) {
        const row = await this.wods.byId(wodId);
        if (!row || row.state !== 'published') throw new NotFoundError();
        return { viewer: 'coach' as const, state: row.state, deliveredAt: null };
      }
      const row = await this.wods.publishedVisibleTo(actor.userId, wodId);
      if (!row) throw new NotFoundError();
      return { viewer: 'athlete' as const, state: row.state, deliveredAt: null };
    });
  }
}
