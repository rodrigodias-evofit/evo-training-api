export const exempt: ReadonlyArray<{ table: string; reason: string }> = [
  { table: '_prisma_migrations', reason: 'controle do Prisma; só evo_migrator escreve' },
  { table: 'login_throttle', reason: 'chave sem dado de pessoa (HMAC)' },
  { table: 'consent_texts', reason: 'tabela global sem dado de pessoa' },
  { table: 'audit_log', reason: 'política própria' },
  { table: 'feature_flags', reason: 'chaves globais, sem dado de pessoa' },
];
