# Versões

## v0.4.0 | 17/12/2026 | Sprint 3, semana do aluno, IA, revisão e aprovação

**Entrou**
- Semana do aluno: criar em branco, a partir da semana anterior ou com proposta da IA. Duas semanas a menos de 7 dias uma da outra não coexistem.
- Fila de trabalhos no próprio banco. A IA roda fora de qualquer transação, e o resultado só é gravado depois de conferir de novo vínculo, autorização de saúde e regras do método.
- Revisão: edição com controle de revisão, validação sem gravar, diferença contra a semana anterior e decisão sobre cada mudança da IA.
- Aprovação e publicação. A árvore publicada fica imutável no banco. Nova versão copia a árvore e só muda o que o aluno vê depois de aprovada.
- Semana atual do aluno, sem marca de IA, lesão nem texto de revisão.
- A matriz de auditoria passou a provar 19 ações com gatilho real.

**Testes:** 2252 testes, na verificação completa do GitHub. Também passou o teste de ponta a ponta com API, banco, web e aplicativo no navegador, todos reais.

**Sem teste ou com limite conhecido**
- Chamada a um provedor de IA real. Os testes usam o gateway falso.
- Carga real e várias instâncias do trabalhador.
- Antes de subir o trabalhador em produção, rode `node scripts/migrate-pgboss.mjs`.

**Como voltar:** `node scripts/migrate-down.mjs v0.3.0 --confirm-data-loss` apaga semanas, versões e árvores. Depois, coloque a imagem da v0.3.0.

## v0.3.0 | 17/12/2026 | Sprint 2, método, ficha e autorizações

**Entrou**
- Motor do método: regras, cargas, formatos e validação da semana, sem IA.
- Catálogo com 120 exercícios da plataforma, exercícios da equipe e substitutos por equipamento ausente.
- As seis autorizações do aluno, com texto versionado. Revogar vale no pedido seguinte. Apagar não tem volta.
- Ficha, marcas de 1RM e lesões. Só o aluno e o treinador vinculado leem lesão, e só com a autorização de saúde em vigor.
- Comandos `catalog:import` e `flag:set`.

**Testes:** 1506 testes, na verificação completa do GitHub. Também passou o teste de ponta a ponta com API, banco, web e aplicativo no navegador, todos reais.

**Sem teste ou com limite conhecido**
- O treinador piloto ainda precisa conferir as regiões do corpo e o impacto dos 120 exercícios.
- Os textos das autorizações aguardam revisão jurídica. Não os use em produção antes disso.
- Dois treinadores que salvam a mesma ficha no mesmo instante ainda podem se sobrepor.
- Envio de e-mail por SMTP real e carga real.

**Como voltar:** `node scripts/migrate-down.mjs v0.2.0 --confirm-data-loss` apaga ficha, marcas, lesões, autorizações e catálogo. Depois, coloque a imagem da v0.2.0.

## v0.2.0 | 17/12/2026 | Sprint 1, acesso e equipes

**Entrou**
- Entrar, sair, aparelhos conectados, bloqueio por tentativas e aceite de termos.
- Equipes, convites por e-mail, papéis e redefinição de senha.
- Vínculo entre aluno e treinador. Só o treinador vinculado abre o aluno.
- Auditoria só de acréscimo, com consulta para o administrador e limpeza depois de 5 anos.
- Comandos `team:create`, `team:invite-admin` e `audit:purge`.

**Testes:** 672 testes, na verificação completa do GitHub. Também passou o teste de ponta a ponta com API, banco, web e aplicativo no navegador, todos reais.

**Sem teste ou com limite conhecido**
- Envio de e-mail por SMTP real. O desenvolvimento grava o e-mail em arquivo.
- Carga real.
- O proxy de produção não pode registrar o caminho de `/invite/` nem a consulta de `/reset`.

**Como voltar:** `node scripts/migrate-down.mjs v0.1.0 --confirm-data-loss` desce até a 0001 e apaga contas e auditoria. Depois, coloque a imagem da versão anterior.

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
