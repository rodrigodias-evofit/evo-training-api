import { Injectable } from '@nestjs/common';
import type { EraseContext, ErasePhase, ExportEntry, PersonalDataParticipant } from '../../../platform/privacy/index.js';
import type { PhotoPurpose } from '../domain/photo-policy.js';
import { PhotoService } from './photo.service.js';

const PURPOSES: PhotoPurpose[] = ['meal', 'album'];

/**
 * Participante de dados pessoais do módulo `media` (HIST-ET-027). Usa só a interface fechada de `PhotoService` (nunca SQL em `photos`).
 * Exportação (L-62, L-67): toda foto `active` do aluno sai decifrada, mesmo com a autorização revogada, por `readForOwnExport`,
 * que confere a exportação em andamento pela porta EXPORT_CONTEXT. Fase `health`: cada foto `pending` ou `active` vai para `deleting`
 * por `markDeleting` (única via) e o id fica em `cleanup.photos`. `finalize` apaga objeto e linha agora (`purgeNow`) e repete a busca:
 * o orquestrador o chama duas vezes, e a segunda chamada é a passada final (L-68).
 */
@Injectable()
export class MediaPrivacyParticipant implements PersonalDataParticipant {
  readonly module = 'media';
  readonly tables = ['photos'] as const;
  readonly keeps = [] as const;
  readonly order = 30;

  constructor(private readonly photos: PhotoService) {}

  async *export(athleteId: string, ctx: { exportRequestId: string }): AsyncIterable<ExportEntry> {
    const meta: Array<{ id: string; finalidade: PhotoPurpose; angulo: string | null; data: string | null; criadaEm: string }> = [];
    const files: ExportEntry[] = [];
    for (const purpose of PURPOSES) {
      for (const p of await this.photos.listMeta(athleteId, purpose, { statuses: ['active'] })) {
        meta.push({ id: p.id, finalidade: purpose, angulo: p.angle, data: p.takenOn, criadaEm: p.createdAt.toISOString() });
        const day = p.takenOn ?? p.createdAt.toISOString().slice(0, 10);
        files.push({ kind: 'file', path: `${purpose}/${day}-${p.id}.jpg`, read: () => this.photos.readForOwnExport(athleteId, p.id, ctx.exportRequestId) });
      }
    }
    yield { path: 'fotos', json: meta };
    yield* files;
  }

  async erase(athleteId: string, phase: ErasePhase, ctx: EraseContext): Promise<void> {
    if (phase !== 'health') return;
    const ids = await this.liveIds(athleteId);
    await ctx.remember('photos', ids);
    for (const id of ids) await this.photos.markDeleting(id);
  }

  async finalize(athleteId: string, cleanup: Readonly<Record<string, readonly string[]>>): Promise<void> {
    for (const id of cleanup.photos ?? []) await this.photos.purgeNow(id);
    // Foto que escapou entre as fases (envio em curso): a fase 3 da rota 88 não a ativa (usuário `erasing`, L-68), mas a linha pode existir.
    // `purgeNow` passa a foto a `deleting` sem enfileirar `media.purge`: nenhum trabalho fica na fila com o id apagado.
    for (const id of await this.liveIds(athleteId)) await this.photos.purgeNow(id);
  }

  private async liveIds(athleteId: string): Promise<string[]> {
    const out: string[] = [];
    for (const purpose of PURPOSES) out.push(...(await this.photos.listIdsForAthlete(athleteId, purpose, ['pending', 'active'])));
    return out;
  }
}
