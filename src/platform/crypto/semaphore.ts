/** Limita quantas tarefas rodam ao mesmo tempo (os hashes Argon2 gastam memória). */
export class Semaphore {
  private active = 0;
  private readonly waiting: Array<() => void> = [];
  constructor(private readonly max: number) {}

  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= this.max) await new Promise<void>((resolve) => this.waiting.push(resolve));
    else this.active++;
    try {
      return await fn();
    } finally {
      const next = this.waiting.shift();
      if (next) next(); // passa a vaga adiante sem mudar o contador
      else this.active--;
    }
  }
}
