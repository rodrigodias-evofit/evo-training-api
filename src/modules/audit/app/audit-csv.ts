// Rota 26 (HIST-ET-028): formato do arquivo CSV da auditoria. Funções puras, sem banco e sem relógio.
// Separador `;`, UTF-8 com BOM, fim de linha CRLF. Nenhuma coluna traz `meta`.
import { CSV_COLUMNS } from '../api/dto/audit-export.dto.js';

export { CSV_COLUMNS };

/** Valor que começa assim vira fórmula numa planilha: a célula ganha um apóstrofo na frente. */
const FORMULA = /^[=+\-@\t\r]/;

export function csvCell(v: string | null | undefined): string {
  let s = v ?? '';
  if (FORMULA.test(s)) s = `'${s}`; // neutraliza fórmula em planilha
  return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export const csvLine = (cells: ReadonlyArray<string | null | undefined>): string => cells.map(csvCell).join(';') + '\r\n';

/** Abre com acentos no Excel. */
export const CSV_BOM = '\uFEFF';

/** Linha lida do banco para o arquivo (só as colunas do CSV; `meta` nunca é lido). */
export interface AuditCsvRow {
  occurred_at: Date;
  actor_user_id: string | null;
  actor_roles: string | null;
  action: string;
  subject_user_id: string | null;
  object_type: string | null;
  object_id: string | null;
  request_id: string | null;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

/** `AAAA-MM-DD HH:mm:ss` no fuso `timeZone` (o da equipe). */
export function zonedDateTime(d: Date, timeZone: string): string {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    });
    formatters.set(timeZone, f);
  }
  const p: Record<string, string> = {};
  for (const part of f.formatToParts(d)) p[part.type] = part.value;
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
}

/** Uma linha de dados, na ordem de CSV_COLUMNS. */
export function auditCsvLine(r: AuditCsvRow, timeZone: string): string {
  return csvLine([
    zonedDateTime(r.occurred_at, timeZone),
    r.actor_user_id,
    r.actor_roles,
    r.action,
    r.subject_user_id,
    r.object_type,
    r.object_id,
    r.request_id,
  ]);
}

/** Cabeçalho do arquivo: BOM e a linha com os nomes das colunas. */
export const csvHeader = (): string => CSV_BOM + csvLine(CSV_COLUMNS);

/** Nome do arquivo baixado. `from` e `to` já passaram pela validação de data (AAAA-MM-DD). */
export const csvFilename = (from: string, to: string): string => `auditoria-${from}-${to}.csv`;
