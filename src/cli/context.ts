import { NestFactory } from '@nestjs/core';
import type { INestApplicationContext } from '@nestjs/common';
import { AppModule } from '../app.module.js';

export type CliRole = 'app' | 'ops' | 'migrator';

/**
 * Contexto Nest do comando. Só `migrator` copia MIGRATION_DATABASE_URL em DATABASE_URL.
 * `ops` não troca DATABASE_URL: o comando chama `db.globalTransaction`, que usa OPS_DATABASE_URL (papel evo_ops).
 */
export async function createCliContext(role: CliRole): Promise<INestApplicationContext> {
  if (role === 'migrator') {
    const url = process.env.MIGRATION_DATABASE_URL;
    if (!url) throw new Error('MIGRATION_DATABASE_URL ausente');
    process.env.DATABASE_URL = url;
  }
  return NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
}
