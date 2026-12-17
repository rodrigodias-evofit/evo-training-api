import { Injectable } from '@nestjs/common';
import type { JobHandler } from './tenant-job.js';
import type { QueueName } from './queues.js';

/** Quem trata um tipo de trabalho o registra em `onModuleInit` (L-27: registro por método). Nome repetido lança erro. */
@Injectable()
export class JobRegistry {
  private readonly handlers = new Map<QueueName, JobHandler>();

  register(queue: QueueName, handler: JobHandler): void {
    if (this.handlers.has(queue)) throw new Error(`trabalhador já registrado para ${queue}`);
    this.handlers.set(queue, handler);
  }

  entries(): Array<[QueueName, JobHandler]> {
    return [...this.handlers.entries()];
  }
}
