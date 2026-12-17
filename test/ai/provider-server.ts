// Servidor HTTP local que faz o papel do fornecedor. Nenhum teste chama a rede de verdade.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface Seen {
  method: string;
  url: string;
  headers: IncomingMessage['headers'];
  body: string;
}
export type Responder = (req: Seen, res: ServerResponse, n: number) => void | Promise<void>;
export interface LocalProvider {
  baseUrl: string;
  seen: Seen[];
  setResponder(r: Responder): void;
  close(): Promise<void>;
}

export async function startProvider(initial: Responder): Promise<LocalProvider> {
  let responder = initial;
  const seen: Seen[] = [];
  const sockets = new Set<import('node:net').Socket>();
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const s: Seen = { method: req.method ?? '', url: req.url ?? '', headers: req.headers, body: Buffer.concat(chunks).toString('utf8') };
      seen.push(s);
      void Promise.resolve(responder(s, res, seen.length)).catch(() => res.destroy());
    });
  });
  server.on('connection', (s) => {
    sockets.add(s);
    s.on('close', () => sockets.delete(s));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as AddressInfo).port;
  return {
    baseUrl: `http://127.0.0.1:${port}/api/v1`,
    seen,
    setResponder: (r) => { responder = r; },
    close: () => new Promise<void>((r) => { for (const s of sockets) s.destroy(); server.close(() => r()); }),
  };
}

export const json = (res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void => {
  res.writeHead(status, { 'content-type': 'application/json', ...headers });
  res.end(JSON.stringify(body));
};

/** Resposta 200 no formato do fornecedor, com a semana no `content`. */
export const completion = (content: unknown, usage: Record<string, unknown> = { prompt_tokens: 1000, completion_tokens: 2000, cost: 0.09 }, finish = 'stop') => ({
  id: 'cmpl-teste', choices: [{ finish_reason: finish, message: { role: 'assistant', content: typeof content === 'string' ? content : JSON.stringify(content) } }], usage,
});
