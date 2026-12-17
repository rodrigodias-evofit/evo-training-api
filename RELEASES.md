# Versões

## v0.1.0 | 17/12/2026 | Sprint 0, fundação

**Entrou**
- Banco PostgreSQL 18 com separação por equipe feita pelo próprio banco e três papéis de acesso.
- Formato único de erro, registro sem dado pessoal, `/healthz` e `/readyz`.
- Verificação do código, ensaio de descida da migração e teste de 60 pedidos concorrentes sem vazamento.

**Testes:** 101 testes. `scripts/verificar` terminou sem erro.

**Sem teste ou com limite conhecido**
- Queda de conexão no meio de uma transação.
- Carga real.
- A imagem Docker foi construída, mas não executada.
- `nestjs-zod` 5.6.0 declara suporte até o NestJS 11. Com o 12, os testes passaram.

**Como voltar:** Colocar a imagem da versão anterior. `node scripts/migrate-down.mjs` desce a migração 0001.
