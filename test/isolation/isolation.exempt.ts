export const exempt: ReadonlyArray<{ table: string; reason: string }> = [
  { table: '_prisma_migrations', reason: 'controle do Prisma; só evo_migrator escreve' },
];
