// Respostas grandes de servidor falso local, para provar que o cliente para no limite sem esperar o fim do corpo.
import type { ServerResponse } from 'node:http';

export interface BigBodyStats {
  /** Bytes que o servidor conseguiu escrever antes de o cliente fechar a conexão. */
  written: number;
  /** true quando o cliente fechou a conexão antes do fim. */
  closedEarly: boolean;
}

/**
 * Corpo sem `content-length` (em pedaços) que nunca termina: escreve 64 KB por vez até o cliente fechar a conexão.
 * Um cliente que lê o corpo inteiro antes de medir só para no tempo limite.
 */
export function endlessBody(res: ServerResponse, status = 200): BigBodyStats {
  const stats: BigBodyStats = { written: 0, closedEarly: false };
  const chunk = Buffer.alloc(64 * 1024, 0x61);
  res.writeHead(status, { 'content-type': 'application/json' });
  res.on('close', () => { stats.closedEarly = true; });
  const pump = (): void => {
    while (!res.destroyed && !stats.closedEarly) {
      stats.written += chunk.length;
      if (!res.write(chunk)) {
        res.once('drain', pump);
        return;
      }
    }
  };
  pump();
  return stats;
}

/** Declara `content-length` acima do limite, envia só 1 KB e segura a conexão aberta. Um cliente que lê o corpo inteiro só para no tempo limite. */
export function declaredTooLarge(res: ServerResponse, declared: number, status = 200): void {
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': String(declared) });
  res.write(Buffer.alloc(1024, 0x61));
}
