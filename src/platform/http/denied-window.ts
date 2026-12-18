/** Janela de agrupamento do `authz.denied` da guarda, em milissegundos. */
export const DENIED_WINDOW_MS = 60_000;
/** Teto de chaves guardadas. Passou dele, as chaves vencidas saem; se ainda passar, saem as mais antigas. */
export const DENIED_WINDOW_MAX_KEYS = 10_000;

/**
 * Agrupa recusas repetidas: a mesma chave (equipe, ator, método, rota e regra) grava uma linha por janela.
 * A memória é por instância da API. Com várias instâncias, cada uma grava a sua linha por janela,
 * e um reinício zera a memória. A auditoria perde a contagem exata das repetições, nunca a primeira recusa da janela.
 */
export class DeniedWindow {
  private readonly until = new Map<string, number>();

  constructor(
    private readonly windowMs = DENIED_WINDOW_MS,
    private readonly maxKeys = DENIED_WINDOW_MAX_KEYS,
    private readonly now: () => number = Date.now,
  ) {}

  /** true: grave a linha (e a chave fica marcada até o fim da janela). false: já houve linha nesta janela. */
  take(key: string): boolean {
    const t = this.now();
    const end = this.until.get(key);
    if (end !== undefined && end > t) return false;
    this.until.delete(key); // reinsere no fim: a ordem do Map fica a de marcação
    this.until.set(key, t + this.windowMs);
    if (this.until.size > this.maxKeys) this.prune(t);
    return true;
  }

  /** Desfaz a marca quando a gravação falhou: a próxima recusa tenta de novo. */
  release(key: string): void {
    this.until.delete(key);
  }

  get size(): number {
    return this.until.size;
  }

  private prune(t: number): void {
    for (const [k, end] of this.until) if (end <= t) this.until.delete(k);
    for (const k of this.until.keys()) {
      if (this.until.size <= this.maxKeys) break;
      this.until.delete(k);
    }
  }
}
