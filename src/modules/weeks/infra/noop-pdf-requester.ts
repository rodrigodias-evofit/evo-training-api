import { Injectable } from '@nestjs/common';
import type { PdfRequestPort } from '../domain/pdf-request.port.js';

/** Não faz nada: sem PDF real, o aluno vê a semana por `published_at` (RF-7.9). */
@Injectable()
export class NoopPdfRequester implements PdfRequestPort {
  readonly statusAfterRequest = 'none' as const;
  async requestWeekPdf(): Promise<void> {
    // sem efeito até a HIST-ET-017
  }
}
