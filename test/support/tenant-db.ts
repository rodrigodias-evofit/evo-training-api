// Monta Db + PrismaService para os testes, no papel `app` (e opcionalmente `evo_ops`).
import { Db } from '../../src/platform/db/db.js';
import { PrismaService } from '../../src/platform/db/prisma.service.js';

export function makeDb(appUrl: string, max = 3, opsUrl?: string): { prisma: PrismaService; db: Db } {
  const prisma = new PrismaService(appUrl, max, opsUrl);
  return { prisma, db: new Db(prisma) };
}

/** Junta mensagem e metadados de um erro do Prisma para procurar o código do PostgreSQL. */
export function errText(e: unknown): string {
  const x = e as { message?: string; meta?: unknown; code?: string };
  return `${x?.code ?? ''} ${x?.message ?? ''} ${JSON.stringify(x?.meta ?? {})}`;
}
