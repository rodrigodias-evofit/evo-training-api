// Único ponto de rede do módulo `ai` (BR-6: chamada de rede só em *.client.ts e platform).
// O cabeçalho de autorização é montado por quem chama e nunca entra em erro: toda falha daqui sai como um dos três tipos abaixo, sem mensagem de origem.

export interface HttpResult {
  status: number;
  retryAfter: string | null;
  text: string;
}
export class HttpTimeoutError extends Error {
  readonly code = 'HTTP_TIMEOUT';
  constructor() {
    super('tempo limite da chamada externa');
  }
}
export class HttpNetworkError extends Error {
  readonly code = 'HTTP_NETWORK';
  /** `answered`: a resposta já tinha começado quando a conexão caiu, então o fornecedor pode ter cobrado. */
  constructor(readonly answered = false) {
    super('falha de rede na chamada externa');
  }
}
export class HttpTooLargeError extends Error {
  readonly code = 'HTTP_TOO_LARGE';
  constructor() {
    super('resposta externa grande demais');
  }
}
export type HttpPost = (url: string, init: { headers: Record<string, string>; body: string; timeoutMs: number }) => Promise<HttpResult>;

const MAX_RESPONSE_CHARS = 2_000_000;

/** POST com tempo limite que vale também para a leitura do corpo. Sem redirecionamento: a chave nunca segue para outro endereço. */
export const postJson: HttpPost = async (url, init) => {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), Math.max(1, init.timeoutMs));
  let answered = false;
  try {
    const res = await fetch(url, { method: 'POST', headers: init.headers, body: init.body, signal: ctrl.signal, redirect: 'error' });
    answered = true;
    const text = await res.text();
    if (text.length > MAX_RESPONSE_CHARS) throw new HttpTooLargeError();
    return { status: res.status, retryAfter: res.headers.get('retry-after'), text };
  } catch (e) {
    if (e instanceof HttpTooLargeError) throw e;
    if (ctrl.signal.aborted) throw new HttpTimeoutError();
    throw new HttpNetworkError(answered);
  } finally {
    clearTimeout(timer);
  }
};
