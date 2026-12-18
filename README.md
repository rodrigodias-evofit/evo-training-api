# evo-training-api

API do Evo-Training: NestJS 12, PostgreSQL 18, Prisma 7.10.1, TypeScript 6.0.3. Guarda dado de saúde, então o isolamento entre equipes vale no banco (RLS), mesmo que a aplicação erre.

## Requisitos
- Node 24.24.0 e Yarn 4.19.0 (Corepack).
- Docker, para o banco de desenvolvimento.
- Comando `heavy` (fila de comandos pesados desta máquina de 8 GB).

## Subir
```
scripts/dev-up.sh            # sobe o banco na porta 55432, cria os papéis e aplica as migrações
heavy yarn build
set -a; . .dev/secrets.env; set +a
export DATABASE_URL="postgresql://app:${EVO_APP_PASSWORD}@127.0.0.1:55432/evo_dev"
export OPS_DATABASE_URL="postgresql://evo_ops:${EVO_OPS_PASSWORD}@127.0.0.1:55432/evo_dev"
node dist/main.js            # ou: yarn dev
curl http://127.0.0.1:4310/healthz
```
Os segredos de desenvolvimento ficam em `.dev/secrets.env` (fora do Git). Nenhum script imprime senha.
As variáveis da API estão em `.env.example` (só os nomes).

## Papéis do banco
| Papel | Uso | Observação |
|---|---|---|
| `evo_migrator` | migrações | `BYPASSRLS`, sem superusuário. `CREATEDB` só em desenvolvimento. |
| `app` | a API | `NOBYPASSRLS`. Nunca dono de tabela. |
| `evo_ops` | comandos de `src/cli` | `NOBYPASSRLS`. Só `Db.globalTransaction`. |

## Regras que o código segue
- `set_config('app.tenant_id', $1, true)`: sempre `true`. `false` vazaria a equipe para a próxima requisição do pool. Um teste de texto reprova `false`.
- Tabela nova com `tenant_id` chama `SELECT evo_enable_tenant_rls('<tabela>', 'crud'|'append'|'read')` na mesma migração (`scripts/check-rls.mjs`) e entra em `src/platform/db/table-registry.ts`. Sem registro, `test/isolation/rls.generated.spec.ts` reprova.
- Toda migração tem `down.sql`. A marca `-- evo:destroys-data` exige `--confirm-data-loss`.
- Imports locais terminam em `.js` (ESM). Módulos só importam outros por `../<nome>/index.js` (`scripts/check-boundaries.mjs`).

## Comandos
```
scripts/verificar --fast       # instala, lint, generate, tsc, limites, RLS, segredos, testes unitários
scripts/verificar --full       # --fast + testes de integração + diferença do esquema + audit + nomes
scripts/verificar --rollback   # ensaio: desce a 0001, sobe de novo, compara a sonda
node scripts/migrate-down.mjs <tag> --target-db <banco> [--confirm-data-loss]
```
`migrate-down.mjs` mostra o host e o banco de `MIGRATION_DATABASE_URL` antes de agir. `--target-db` precisa ser igual ao banco da URL. Fora de `localhost` e `127.0.0.1`, a descida exige também `EVO_DOWN_APPROVED_BY_OWNER=1`, depois da aprovação do dono por escrito (`docs/rollback.md`, seção 8).
Não rode `scripts/verificar` dentro de `heavy`: ele já usa a fila em cada passo pesado.
