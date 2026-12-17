import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module.js';
import { Db } from '../platform/db/index.js';
import { commands } from './commands.js';

/** Uso: node dist/cli/main.js <comando>. Precisa de OPS_DATABASE_URL (papel evo_ops). */
async function run(): Promise<void> {
  const name = process.argv[2] ?? '';
  const cmd = commands[name];
  if (!cmd) {
    console.error(`comando desconhecido. Comandos: ${Object.keys(commands).join(', ')}`);
    process.exitCode = 1;
    return;
  }
  const app = await NestFactory.createApplicationContext(AppModule, { logger: false });
  try {
    await cmd(app.get(Db), (m) => console.log(m));
  } finally {
    await app.close();
  }
}
void run();
