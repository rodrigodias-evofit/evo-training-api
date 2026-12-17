import { Injectable } from '@nestjs/common';
import { WeeksRepository } from '../infra/weeks.repository.js';

/** Dado o pedido de IA, o id da versão que ele gerou (rota 61). Roda dentro da transação da consulta. */
@Injectable()
export class WeekSubject {
  constructor(private readonly repo: WeeksRepository) {}
  versionIdByAiRequest(aiRequestId: string): Promise<string | null> {
    return this.repo.versionIdByAiRequest(aiRequestId);
  }
}
