import { Injectable } from '@nestjs/common';
import { PdfArtifactsRepository, type PdfKind } from '../infra/pdf-artifacts.repository.js';

export interface PdfArtifactSubject { kind: PdfKind; weekVersionId: string | null; wodId: string | null }

/** Leitura que o provedor usa para descobrir a que objeto o artefato pertence. Roda na transação atual. */
@Injectable()
export class PdfArtifactsQuery {
  constructor(private readonly repo: PdfArtifactsRepository) {}

  async subjectOf(artifactId: string): Promise<PdfArtifactSubject> {
    const a = await this.repo.find(artifactId);
    if (!a) throw new Error('artefato de PDF não encontrado');
    return { kind: a.kind, weekVersionId: a.weekVersionId, wodId: a.wodId };
  }
}
