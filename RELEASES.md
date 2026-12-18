# Versões

## v0.8.0 | 18/12/2026 | Decisões do dono: cifra da saúde, idade, prazos de guarda, aviso versão 2 e cópia de segurança

**Entrou**
- Texto livre de saúde cifrado na aplicação: nota da lesão, nota do alerta de dor, nota do treino, descrição da refeição e alimentos da análise. Cada valor fica preso à linha e à equipe. A chave sai de `PHOTO_MASTER_KEY` e é diferente da chave das fotos, e `keys:rewrap` também troca a chave do texto. Migrações 031 e 032; num banco com dado, rode `health:encrypt-backfill` entre as duas (docs/rollback.md, seção 11).
- Convite de aluno: quem convida confirma que o aluno tem 18 anos ou mais. Quem confirmou e quando ficam guardados (migração 029).
- Prazos de guarda: IP e registro de acesso por 6 meses, auditoria por 6 meses, conta parada há 12 meses recebe aviso e é apagada 30 dias depois, e a prova de aceite fica 5 anos depois do fim da conta. Um trabalho diário aplica os prazos às 03:30. O último administrador da equipe nunca é apagado por falta de uso (migração 030).
- O aviso de privacidade e as autorizações passaram para a versão 2. Todos aceitam de novo, e os aceites antigos ficam guardados (migração 033).
- Cópia diária cifrada neste Mac, com ensaio de restauração (`docs/backup.md`), e rede interna para o serviço de PDF (`docs/rede-pdf.md`, `deploy/compose.prod.example.yaml`).
- Os agentes de código não leem os arquivos de segredo.

**Testes:** testes rápidos, testes com banco e o ensaio de volta para a v0.7.1.

**Sem teste ou com limite conhecido**
- O banco não consegue mais buscar palavra nos campos cifrados.
- O envio real do e-mail de conta parada e o trabalho diário em produção.

**Como voltar:** a volta para a v0.7.1 tem um passo no meio. Primeiro, desça até a 032. Depois, rode `health:decrypt-rollback --confirm`, que devolve o texto de saúde às colunas de texto puro. Só então desça a 031 e as anteriores, com `--confirm-data-loss`. Siga `docs/rollback.md`, seção 11, e peça a aprovação do dono antes, porque durante a volta o texto de saúde fica sem cifra.

## v0.7.1 | 18/12/2026 | Correções da auditoria de segurança

**Entrou**
- Apagamento da conta: as escritas do aluno, no aplicativo e em lote, travam o usuário ativo, e a passada final repete as fases de saúde e do resto. Um lote atrasado não grava mais dado de saúde depois do apagamento.
- PDF: o PDF usa o treinador do vínculo ativo de hoje. A aprovação recusa aluno desativado. A publicação do WOD confere a turma de novo. O PDF que sobra de um apagamento sai do armazenamento.
- Limites: teto de fotos por aluno (álbum 200, refeição 2000), um CSV da auditoria por equipe de cada vez e 10 por hora por administrador, 60 s entre reenvios de convite e 50 convites por equipe em 24 h.
- O aluno não recebe mais o id dos colegas no quadro do WOD. Revogar várias vezes a mesma autorização não grava linha nova.
- IA: limites do rascunho iguais aos da semana, o nome do exercício segue uma regra única, cada tentativa de custo desconhecido cobra uma reserva e o provedor não troca de modelo sozinho.
- Produção: a configuração exige https e `sslmode` seguro no banco, as respostas externas têm tamanho máximo, o `/readyz` guarda o resultado por 2 s e as negações iguais de autorização ficam agrupadas por 60 s.
- Operação: o rollback exige o banco alvo e aprovação para host remoto, e `audit:purge` só apaga com `--confirm`, registrando `audit.purge`. O procedimento de incidente traz os comandos certos e a ordem de troca de segredos. Também há `SECURITY.md`, `docs/producao-papeis.md` e procura de segredos no histórico.
- Cadeia de suprimentos: scripts de instalação desligados, imagens fixadas por digest, Dependabot e CODEOWNERS.
- Migração `202701010028_s6_sweep_tenants`: as varreduras de privacidade rodam também em equipe suspensa. A migração não apaga dado.

**Testes:** 1346 testes rápidos e a verificação com banco passaram. O ensaio de ida e volta das migrações também passou. A auditoria fechou com 113 achados: 84 corrigidos, 18 aceitos, 11 que dependem do dono e nenhum aberto. Não houve achado crítico. A linha de base está em `docs/audit/AUDIT_BASELINE.json`.

**Sem teste ou com limite conhecido**
- O texto livre de saúde não tem cifra na aplicação. Cifrar exige migrar dado de saúde, e essa migração depende da aprovação do dono.
- Os limites novos são constantes no código.

**Como voltar:** `node scripts/migrate-down.mjs v0.7.0 --target-db <banco>` tira só a função `gate_sweep_tenants()`. Depois, coloque a imagem da v0.7.0.

## v0.7.0 | 18/12/2026 | Sprint 6, evolução, direitos do titular e fechamento

**Entrou**
- Peso e medidas (HIST-ET-025): o aluno registra e vê o gráfico e a diferença. O treinador vê só com as autorizações (a) e (f).
- Álbum de evolução (HIST-ET-026): fotos de frente, lado e costas, cifradas e sem EXIF, com comparação de duas datas. Apagar tira a foto na hora. A estimativa de gordura responde sempre "recurso desligado".
- Direitos do titular (HIST-ET-027): exportar os dados (JSON e fotos em um arquivo, link de 48 h com senha), apagar a conta com senha (autorizações e auditoria ficam só com identificador), histórico de quem abriu dados de saúde e fotos, aviso de privacidade e `docs/incidente.md`.
- Fechamento (HIST-ET-028): CSV da auditoria (`audit.export`), ciclo completo com duas equipes, teste com as seis autorizações revogadas, carga TP-15, `docs/rollback.md` e `scripts/reapply-erasures.mjs`, lista de acessibilidade honesta.
- Apagar a conta tira também a resposta guardada de outro usuário que citava o aluno (por exemplo, o convite).

**Testes:** 1248 testes rápidos e 2470 com banco. Carga: leitura p95 86 ms, escrita p95 239 ms, 0 erro 5xx, 0 dado cruzado. Também passou o teste real do sprint 6, duas vezes seguidas, com API, banco, serviço de PDF, web e aplicativo reais: medidas com (a) e (f), álbum cifrado e sem EXIF, gordura desligada, exportação com senha, apagamento da conta com o banco e o disco conferidos, histórico de acessos, uso de IA e CSV da auditoria, e registros sem dado pessoal.

**Sem teste ou com limite conhecido**
- Provedor de IA real, armazenamento S3 real e a imagem Docker. Lista completa em `docs/release-v0.7.0.md`, seção "Não feito".
- O limite por IP vale por instância.
- A API exige `PRIVACY_CONTACT_EMAIL`, além de `PHOTO_MASTER_KEY` e `PHOTO_LINK_SECRET`.

**Como voltar:** `node scripts/migrate-down.mjs v0.6.0 --confirm-data-loss --target-db <banco>` apaga medidas, pedidos de exportação e de apagamento. Depois, coloque a imagem da v0.6.0. Depois de restaurar uma cópia antiga, siga `docs/rollback.md` para reaplicar os apagamentos.

## v0.6.0 | 18/12/2026 | Sprint 5, turmas, WOD, refeições e análise por IA

**Entrou**
- Turmas e WOD (HIST-ET-021): o treinador monta o WOD em blocos, com Rx e escalado, e publica para uma turma.
- WOD no aplicativo e PDF do WOD (HIST-ET-022): o aluno registra o resultado; o quadro mostra só quem ativou a opção. O PDF do WOD não leva nome, resultado nem observações.
- Refeições com foto (HIST-ET-023): a foto é guardada cifrada (AES-256-GCM, uma chave por arquivo) e abre por link assinado de 300 s. O treinador só vê com as autorizações (a) e (f), e cada abertura vai para a auditoria.
- Análise de refeição por IA (HIST-ET-024): desligada por padrão. Só roda com a chave de recurso, a autorização (b) `meal_ai` e a (f). Nenhum nome ou dado pessoal vai no pedido, e o treinador nunca recebe a análise.
- O limite por IP conta pedidos com e sem token em separado. Antes, os pedidos com token de um IP compartilhado travavam o link de foto.
- `scripts/verificar --rollback` confere a volta para a v0.5.0 e mostra as linhas do esquema que mudaram.

**Testes:** 1105 testes rápidos e 2208 com banco. Também passou o teste real do sprint 5, com API, banco, serviço de PDF, web e aplicativo reais: turma e WOD com PDF, resultado e quadro, refeição com foto cifrada e sem EXIF, acesso do treinador com e sem autorização e revogação.

**Sem teste ou com limite conhecido**
- Provedor de IA real e armazenamento S3 real. Antes de ligar a análise, o dono define o limite de gasto e alguém confere uma chamada real com imagem de teste.
- O limite por IP vale por instância.
- Antes de subir o trabalhador em produção, rode `node scripts/migrate-pgboss.mjs`. A API precisa de `PHOTO_MASTER_KEY` e `PHOTO_LINK_SECRET`.

**Como voltar:** `node scripts/migrate-down.mjs v0.5.0 --confirm-data-loss --target-db <banco>` apaga turmas, WODs, resultados, refeições, fotos e análises. Depois, coloque a imagem da v0.5.0.

## v0.5.0 | 17/12/2026 | Sprint 4, PDF da semana e treino sem internet

**Entrou**
- PDF da semana: a aprovação pede o PDF, a fila chama o serviço de PDF com assinatura, e a API guarda o arquivo e o entrega ao treinador e ao aluno (rotas 59 e 60). Erro passageiro tenta de novo até 3 vezes.
- O PDF nunca leva lesão nem as notas dos itens.
- Treino do aluno: envio em lote (rota 64), pacote sem internet com ETag (rota 63), sessões (rotas 65 e 66) e fila de alertas de dor (rotas 67 e 68).
- Alerta de dor só é gravado com a autorização de saúde em vigor. Sem ela, o aparelho guarda o registro e espera.
- `scripts/verificar --rollback` confere a volta para a v0.4.0 com contagem e soma por tabela.

**Testes:** 2739 testes, na verificação completa do GitHub. Também passou o ciclo completo de ponta a ponta (HIST-ET-020), com API, banco, serviço de PDF, web e aplicativo reais.

**Medidas (MacBook Air M1 com 8 GB, tudo na mesma máquina; não valem como medida de produção)**
- Proposta da IA falsa até a semana pronta: 1432 ms (limite 90 s).
- Aprovação até o PDF real pronto: 1956 ms (limite 30 s).
- Leitura da semana: p95 de 26 ms (limite 500 ms). Envio de série: p95 de 19 ms (limite 800 ms).
- Aplicativo sem internet: abrir "Hoje" em 32 ms; salvar uma série em até 18 ms.

**Sem teste ou com limite conhecido**
- Provedor de IA real e armazenamento S3 real.
- O limite de 30 lotes por minuto vale por instância. Com várias instâncias, o limite real se multiplica.
- Antes de subir o trabalhador em produção, rode `node scripts/migrate-pgboss.mjs`.

**Como voltar:** `node scripts/migrate-down.mjs v0.4.0 --confirm-data-loss --target-db <banco>` apaga PDFs, sessões, séries e alertas de dor. Depois, coloque a imagem da v0.4.0.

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

**Como voltar:** `node scripts/migrate-down.mjs v0.3.0 --confirm-data-loss --target-db <banco>` apaga semanas, versões e árvores. Depois, coloque a imagem da v0.3.0.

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

**Como voltar:** `node scripts/migrate-down.mjs v0.2.0 --confirm-data-loss --target-db <banco>` apaga ficha, marcas, lesões, autorizações e catálogo. Depois, coloque a imagem da v0.2.0.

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

**Como voltar:** `node scripts/migrate-down.mjs v0.1.0 --confirm-data-loss --target-db <banco>` desce até a 0001 e apaga contas e auditoria. Depois, coloque a imagem da versão anterior.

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
