import { Controller, Get, Logger, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { once } from 'node:events';
import { attachmentDisposition, NoHealth, Roles } from '../../../platform/http/index.js';
import { currentContext } from '../../../platform/tenancy/index.js';
import { csvHeader } from '../app/audit-csv.js';
import { AuditExportService } from '../app/audit-export.service.js';
import { AUDIT_CSV_HEADERS, AuditExportQueryDto } from './dto/audit-export.dto.js';

/**
 * Rota 26 (HIST-ET-028): auditoria da equipe em CSV, só administrador, só linhas da própria equipe.
 * Um arquivo por equipe de cada vez (409 `AUDIT_EXPORT_BUSY`) e até 10 por administrador por hora (429 `RATE_LIMITED`).
 * Erros de entrada e de janela saem antes do primeiro byte (400 e 422, com o formato de erro de sempre).
 * Depois que o arquivo começou, um erro corta o fluxo e grava só o evento `audit.export.failed` com o `requestId`.
 */
@Roles('admin')
@NoHealth()
@Controller('v1/audit/export.csv')
export class AuditExportController {
  private readonly log = new Logger('AuditExport');

  constructor(private readonly exporter: AuditExportService) {}

  @Get()
  async export(@Query() q: AuditExportQueryDto, @Res() res: Response): Promise<void> {
    const plan = await this.exporter.prepare(q);
    // A trava da equipe vale até o arquivo terminar, falhar ou a conexão cair.
    try {
      // O nome passa pela regra fixa antes de virar cabeçalho (a mesma dos PDFs). Fora dela: erro antes do primeiro byte.
      const disposition = attachmentDisposition(plan.filename);
      res.status(200).set({
        'Content-Type': AUDIT_CSV_HEADERS.contentType,
        'Content-Disposition': disposition,
        'Cache-Control': AUDIT_CSV_HEADERS.cacheControl,
        'X-Content-Type-Options': 'nosniff',
      });
      try {
        await this.write(res, csvHeader());
        for await (const chunk of this.exporter.chunks(plan)) await this.write(res, chunk);
        res.end();
      } catch {
        // nunca a mensagem do erro: ela pode trazer SQL ou valores; o arquivo incompleto não pode parecer completo
        this.log.error(`AUDIT_EXPORT event=audit.export.failed requestId=${currentContext()?.requestId ?? 'n/a'}`);
        res.destroy();
      }
    } finally {
      await plan.lock.release();
    }
  }

  private async write(res: Response, text: string): Promise<void> {
    if (res.destroyed) throw new Error('conexão encerrada');
    if (res.write(text, 'utf8')) return;
    // espera o cliente ler; se a conexão cair antes, para de ler o banco
    const ac = new AbortController();
    try {
      await Promise.race([
        once(res, 'drain', { signal: ac.signal }),
        once(res, 'close', { signal: ac.signal }).then(() => { throw new Error('conexão encerrada'); }),
      ]);
    } finally {
      ac.abort();
    }
  }
}
