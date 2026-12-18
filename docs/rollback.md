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
- Guarde as duas cópias fora do servidor, com acesso restrito: elas têm dado de saúde.
Antes de restaurar uma cópia, leia a seção 9.

## 3. Descer o banco
Pare o trabalhador da fila e a API. Depois rode:
`node scripts/migrate-down.mjs v0.6.0 --confirm-data-loss`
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
2. Restaure o backup.
3. Rode `node scripts/reapply-erasures.mjs --ledger apagamentos.json` (modo seco). O comando lista os alunos que voltaram e não muda nada.
4. Rode de novo com `--confirm`: `node scripts/reapply-erasures.mjs --ledger apagamentos.json --confirm`. O comando recoloca o pedido e põe o trabalho `privacy.erase` na fila; o trabalhador apaga o aluno de novo.
5. Depois que a fila terminar, rode o passo 3 outra vez. A lista de reaplicados tem de ficar vazia.
Sem o livro exportado antes da restauração, um backup mais antigo que o pedido de apagamento não deixa rastro do pedido.
