# Roteiro de volta da versão v0.7.0 para a v0.6.0

Este roteiro é para pessoas. Ele diz quando voltar, o que fazer em cada passo e o que não volta.
`scripts/release-map.json` e `scripts/rollback-check.mjs` descrevem a descida dos dados; `scripts/verificar --rollback` ensaia a descida num banco descartável.
Nenhum agente executa este roteiro em produção. Em produção, cada descida precisa da aprovação do dono (seção 8).

## 1. Quando voltar
Volte só quando a versão v0.7.0 causa um dano que uma correção rápida não resolve. Exemplos:
- a API não sobe, ou `GET /readyz` não responde 200 depois da implantação;
- uma tela ou rota mostra dado de uma equipe a outra, ou dado de saúde a quem não tem autorização;
- a exportação ou o apagamento de conta corrompe dados de outros alunos;
- a sincronização do aplicativo recusa registros que a v0.6.0 aceitava.
Defeito visual ou texto errado não é motivo para voltar: corrija na versão seguinte.

## 2. Cópia de segurança antes de qualquer descida
Faça as duas cópias antes de qualquer passo seguinte e confira que os arquivos existem e não estão vazios.
- Banco: `pg_dump --format=custom --file=backup-AAAA-MM-DD.dump "$MIGRATION_DATABASE_URL"`.
- Armazenamento (fotos e exportações cifradas): `tar -czf armazenamento-AAAA-MM-DD.tgz -C "$STORAGE_DIR" .` (com o driver `disk`). Com S3, copie o balde inteiro com a ferramenta do provedor.
- Confira a cópia do banco antes de seguir: `pg_restore --list backup-AAAA-MM-DD.dump > /dev/null` precisa terminar sem erro, e a lista precisa ter linhas `TABLE DATA` e `POLICY`. Arquivo que não abre não é cópia.
- Guarde as duas cópias fora do servidor, com acesso restrito: elas têm dado de saúde.
- Guarde `PHOTO_MASTER_KEY`, `PHOTO_MASTER_KEY_VERSION` e `PHOTO_MASTER_KEYS_OLD` num cofre de segredos separado das cópias. Sem a chave, as fotos e as exportações da cópia não abrem. Com a chave junto da cópia, quem pega a cópia abre as fotos.
- Cópia automática diária do banco: feita neste Mac às 03:00, cifrada, com as 14 cópias mais novas (`docs/backup.md`). Antes de uma descida, faça mesmo assim a cópia manual acima: a diária pode ter até 24 horas.
- Recuperação a um ponto no tempo (PITR) no provedor do banco: a definir pelo dono.
Antes de restaurar uma cópia, leia as seções 9 e 10.

## 3. Descer o banco
Pare o trabalhador da fila e a API. Depois rode, com `MIGRATION_DATABASE_URL` apontando para o banco que vai descer:
`node scripts/migrate-down.mjs v0.6.0 --confirm-data-loss --target-db <banco>`
O comando mostra primeiro o host e o banco da URL. `--target-db` precisa repetir o nome desse banco; com outro nome, o comando para sem mexer em nada.
Fora de `localhost` e `127.0.0.1`, o comando exige também `EVO_DOWN_APPROVED_BY_OWNER=1`. Defina essa variável só depois da aprovação do dono por escrito (seção 8).
O comando desce as migrações 0027 e 0025 (a HIST-ET-026 não tem migração). Sem `--confirm-data-loss`, ele para e pede a confirmação.
A descida apaga:
- as medidas do corpo (`body_measurements`);
- os pedidos de exportação (`export_requests`);
- os pedidos de apagamento de conta (`deletion_requests`).
As demais tabelas ficam com as mesmas linhas. O ensaio `scripts/verificar --rollback` confere isso por contagem e soma de cada tabela.

## 4. O que NÃO volta
- Apagamento de conta concluído: o aluno apagado continua apagado. Os dados dele não voltam com a descida.
- Mensagens enviadas: e-mails de convite, de redefinição e avisos já saíram.
- Objetos órfãos em `<tenant>/exports/` no armazenamento: os arquivos de exportação ficam sem a linha que os apontava.
Para limpar os órfãos: o comando `storage:prune` não existe nesta versão. Com o driver `disk`, liste os arquivos com
`find "$STORAGE_DIR" -path '*/exports/*' -type f -print`, confira a lista com o operador e apague com `find "$STORAGE_DIR" -path '*/exports/*' -type f -exec rm -i {} +`, que pede confirmação para cada arquivo. Com S3, apague os objetos com o prefixo `<tenant>/exports/` pela ferramenta do provedor, também com a confirmação do operador.

## 5. Voltar o código
A sessão principal volta o código para a etiqueta `v0.6.0` na API, na web, no aplicativo e no serviço de PDF. A API sobe com a imagem da v0.6.0. Nenhum agente troca etiqueta nem envia código.

## 6. Conferir
- `scripts/verificar --full` na etiqueta `v0.6.0` termina com "verificar --full: ok".
- `GET /readyz` responde 200.
- Um administrador entra na web, e um aluno abre o treino do dia no aplicativo.
Se uma conferência falhar, pare e chame a sessão principal antes de qualquer outro passo.

## 7. O que dizer ao aluno
O aplicativo anterior funciona sem a aba "Evolução" e sem a tela "Privacidade". As medidas registradas na v0.7.0 foram apagadas pela descida.
Texto sugerido: "Voltamos a uma versão anterior do aplicativo para corrigir um problema. As medidas do corpo registradas nos últimos dias não estão disponíveis. Seus treinos continuam guardados."
Pedidos de exportação ou de apagamento feitos na v0.7.0 precisam ser feitos de novo quando a versão nova voltar. O apagamento já concluído não precisa.

## 8. Aprovação do dono
Qualquer descida em produção precisa da aprovação do dono, registrada por escrito antes do passo 3. O agente nunca executa a descida em produção. O ensaio em banco descartável (`scripts/verificar --rollback`) não precisa de aprovação.

## 9. Reaplicar apagamentos depois de restaurar um backup
Um backup mais antigo que um pedido de apagamento traz de volta o aluno apagado e perde a linha de `deletion_requests`. Por isso o roteiro usa um livro externo, que guarda só ids e datas.
1. **Antes de restaurar, exporte o livro** no banco vivo: `node scripts/reapply-erasures.mjs --export-ledger apagamentos.json`. Guarde o arquivo. Ele traz só `id`, `tenant_id`, `user_id` e `completed_at` dos pedidos concluídos.
2. Restaure o backup num banco novo, como diz a seção 10.
3. Rode `node scripts/reapply-erasures.mjs --ledger apagamentos.json` (modo seco). O comando lista os alunos que voltaram e não muda nada.
4. Rode de novo com `--confirm`: `node scripts/reapply-erasures.mjs --ledger apagamentos.json --confirm`. O comando recoloca o pedido e põe o trabalho `privacy.erase` na fila; o trabalhador apaga o aluno de novo.
5. Depois que a fila terminar, rode o passo 3 outra vez. A lista de reaplicados tem de ficar vazia.
Sem o livro exportado antes da restauração, um backup mais antigo que o pedido de apagamento não deixa rastro do pedido.
O comando usa só `REAPPLY_DATABASE_URL` (papel `app`) e nunca `DATABASE_URL`. Ele mostra o host e o banco antes de ler ou escrever: confira o alvo no modo seco antes de rodar com `--confirm`.

## 10. Restaurar uma cópia num banco novo
Restaure sempre num banco novo. Não restaure por cima do banco vivo: se a restauração falhar no meio, o banco vivo fica intacto.
Ordem:
1. Exporte o livro de apagamentos do banco vivo (seção 9, passo 1).
2. Confira a cópia: `pg_restore --list backup-AAAA-MM-DD.dump > /dev/null`.
3. Papéis: no servidor de destino, os papéis `evo_migrator`, `app` e `evo_ops` precisam existir antes da restauração. Crie-os com `docker/initdb/00-roles.sql` (como superusuário, com senhas novas guardadas no cofre). A cópia não leva papéis nem senhas.
4. Banco novo: crie o banco com dono `evo_migrator` (`CREATE DATABASE <banco novo> OWNER evo_migrator`). Dentro dele, como `evo_migrator`, rode os grants por banco do `00-roles.sql`: `GRANT USAGE ON SCHEMA public TO app, evo_ops` e `ALTER DEFAULT PRIVILEGES FOR ROLE evo_migrator IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC`. Dê `GRANT CONNECT ON DATABASE <banco novo> TO app, evo_ops, evo_migrator`.
5. Restaure como `evo_migrator`: `pg_restore --exit-on-error --single-transaction --dbname="<URL do evo_migrator no banco novo>" backup-AAAA-MM-DD.dump`. Com `--single-transaction`, um erro desfaz a restauração inteira.
6. Armazenamento: restaure o arquivo `armazenamento-AAAA-MM-DD.tgz` (driver `disk`) ou o balde (S3) da mesma data da cópia do banco.
7. Chave: ponha na API as mesmas `PHOTO_MASTER_KEY`, `PHOTO_MASTER_KEY_VERSION` e `PHOTO_MASTER_KEYS_OLD` do cofre que valiam na data da cópia. Se a chave foi trocada depois da cópia, a versão antiga precisa estar em `PHOTO_MASTER_KEYS_OLD`.
8. Aponte a API e o trabalhador para o banco novo e suba os dois.
9. Confira: `GET /readyz` responde 200; um administrador entra na web; uma conta da equipe abre uma foto de amostra que ela mesma guardou (refeição ou álbum). Se a foto não abrir, falta a versão da chave no anel: pare e confira o cofre antes de qualquer outro passo.
10. Reaplique os apagamentos (seção 9, passos 3 a 5).

### Ensaio de restauração registrado
Data: 2026-12-18, 12:25 UTC. Feito na máquina de desenvolvimento, no contêiner `evo-training-db` (PostgreSQL 18.7, porta 55432), com dois bancos descartáveis apagados no fim.
O banco de origem recebeu todas as migrações, o esquema `pgboss` e a semente de duas equipes do ensaio de volta (`scripts/seed-rollback.mjs`). A cópia saiu com `pg_dump --format=custom`, dentro do contêiner, como `evo_migrator`. O banco novo foi criado pelo `evo_migrator`, com os grants por banco do passo 4, antes do `pg_restore`.
Saída real:
```
origem evo_test_restoresrc_mxsyp37df82de7: 59 tabelas, 53 políticas de RLS, hash do esquema 81c977780c5c
pg_dump --format=custom: 284298 bytes
pg_restore --list: 623 entradas, 57 TABLE DATA, 53 POLICY
pg_restore --exit-on-error --single-transaction: código 0
destino evo_test_restoredst_mxsyp6f552b509: 59 tabelas, 53 políticas de RLS, hash do esquema 81c977780c5c
tabelas com contagem ou soma diferente: nenhuma
RLS no banco novo (papel app, equipe B): 0 linhas de A, 50 linhas de B
resultado: ok
bancos descartáveis apagados: sim
```
O ensaio conferiu contagem e soma de todas as tabelas, o hash do esquema, as políticas de RLS e a separação entre equipes no papel `app`. O ensaio não conferiu a abertura de foto: o banco descartável não tinha armazenamento nem fotos cifradas. Esse passo (passo 9) fica para o primeiro ensaio no ambiente do provedor.

## 11. Texto de saúde cifrado: migrações 031 e 032
O texto livre de saúde fica cifrado no banco: a nota da lesão (`injuries.note`), a nota do alerta de dor (`pain_alerts.note`), a nota da sessão de treino (`workout_sessions.note`), a descrição da refeição (`meals.description`) e a lista de alimentos da análise por IA (`meal_analyses.foods`).
A migração 031 acrescenta as colunas cifradas (`note_enc`, `description_enc`, `foods_enc`). A migração 032 apaga as colunas de texto puro.
A chave é a mesma `PHOTO_MASTER_KEY` do cofre (seção 2). Sem ela, o texto de saúde da cópia não abre.

### Subir num banco vazio
`prisma migrate deploy` aplica a 031 e a 032 sem passo manual. A trava da 032 passa porque não há texto puro.

### Subir num banco com dado
1. Pare a API e o trabalhador da fila. Faça a cópia da seção 2.
2. Rode `prisma migrate deploy` com o papel `evo_migrator`. A 031 entra. A 032 para com `HEALTH_TEXT_NOT_ENCRYPTED` e não apaga nada.
3. Marque a tentativa da 032 como desfeita: `prisma migrate resolve --rolled-back 202701010032_s6_health_text_drop`.
4. Com o código novo e a mesma `PHOTO_MASTER_KEY` da API, rode `npm run cli -- health:encrypt-backfill`. O comando cifra as linhas antigas em lotes de 200, de todas as equipes (ativas e desativadas), e depois confere cada linha: abre o valor cifrado e compara com o texto puro.
5. O comando precisa terminar com "Tudo conferido" e código 0. Com código 1, alguma linha ficou sem cifra ou não conferiu: não siga. Rode o comando de novo e confira a chave.
6. Rode `prisma migrate deploy` de novo. A 032 entra e apaga o texto puro.
7. Suba a API e o trabalhador. Confira que o treinador vê a nota de uma lesão de amostra.

### Voltar para a versão anterior
A versão anterior lê só o texto puro. Por isso a volta devolve o texto ao texto puro antes de apagar as colunas cifradas.
1. Pare a API e o trabalhador. Faça a cópia da seção 2.
2. Desça a 032 com o código ainda novo. O roteiro da seção 3 desce as migrações em ordem inversa. A descida da 032 recria as colunas de texto puro vazias.
3. Rode `npm run cli -- health:decrypt-rollback`. Sem `--confirm`, o comando só conta as linhas e sai com 1.
4. Rode `npm run cli -- health:decrypt-rollback --confirm`. O comando grava o texto aberto nas colunas de texto puro e sai com 0 se todas abriram.
5. Desça a 031 com `--confirm-data-loss`. A descida apaga as colunas cifradas. Sem o passo 4, o texto de saúde gravado depois da 031 se perde.
6. Volte o código (seção 5).
Durante a volta, o texto de saúde fica de novo em texto puro no banco. Peça a aprovação do dono (seção 8) antes do passo 4.

### O que muda para a busca
Nenhuma rota buscava nem ordenava por esses textos. Depois da 031, o banco também não consegue mais: uma busca por palavra nesses campos só funciona abrindo cada linha na aplicação.
