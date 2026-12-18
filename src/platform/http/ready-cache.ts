/** Janela do resultado do /readyz, em milissegundos. Dentro dela, todo pedido usa o mesmo resultado. */
export const READY_CACHE_MS = 2000;

/**
 * Guarda o resultado de uma checagem por `ttlMs`: no máximo uma checagem por janela.
 * Pedidos que chegam enquanto a checagem corre esperam a mesma promessa, sem abrir outra.
 * A checagem não lança: devolve true ou false.
 */
export class ReadyCache {
  private last: { ok: boolean; at: number } | null = null;
  private running: Promise<boolean> | null = null;

  constructor(
    private readonly check: () => Promise<boolean>,
    private readonly ttlMs = READY_CACHE_MS,
    private readonly now: () => number = Date.now,
  ) {}

  get(): Promise<boolean> {
    if (this.last && this.now() - this.last.at < this.ttlMs) return Promise.resolve(this.last.ok);
    this.running ??= this.check()
      .catch(() => false)
      .then((ok) => {
        this.last = { ok, at: this.now() };
        this.running = null;
        return ok;
      });
    return this.running;
  }
}
