import type { INestApplicationContext } from '@nestjs/common';
import type { CliRole } from './context.js';

export interface CliCommand {
  name: string;
  description: string;
  role: CliRole;
  /** Devolve o código de saída. */
  run(args: string[], app: INestApplicationContext): Promise<number>;
}
