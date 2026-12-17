import 'reflect-metadata';
import { commands } from './commands.js';
import { createCliContext } from './context.js';

/** Uso: node dist/cli/main.js <comando> [opções]. `ops` precisa de OPS_DATABASE_URL (papel evo_ops). */
async function run(): Promise<number> {
  const name = process.argv[2] ?? '';
  const cmd = commands.find((c) => c.name === name);
  if (!cmd) {
    console.error('Comando desconhecido. Comandos:');
    for (const c of commands) console.error(`  ${c.name}  ${c.description}`);
    return 2;
  }
  const app = await createCliContext(cmd.role);
  try {
    return await cmd.run(process.argv.slice(3), app);
  } finally {
    await app.close();
  }
}
run().then(
  (code) => {
    process.exitCode = code;
  },
  (e: unknown) => {
    console.error(`Falha: ${(e as { code?: string })?.code ?? 'erro interno'}`); // nunca a mensagem: pode trazer dado
    process.exitCode = 1;
  },
);
