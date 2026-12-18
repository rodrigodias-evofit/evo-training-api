# Variáveis de produção da API

Com `NODE_ENV=production`, a API confere as variáveis na partida (`src/platform/config/config.schema.ts`). Se faltar uma obrigatória ou houver um valor proibido, a API não sobe. A mensagem de erro diz o nome da variável e nunca o valor.

## Obrigatórias em produção

| Variável | Regra |
|---|---|
| `TRUST_PROXY` | Precisa estar escrita: `true` ou `false`. Use `true` quando a API fica atrás de um proxy reverso que grava `X-Forwarded-For`. Use `false` quando o pedido chega direto. Sem o valor escrito, a API não sobe. |
| `WEB_SHARED_SECRET` | 32 bytes ou mais, igual na web e na API (L-81). |
| `PHOTO_MASTER_KEY` | Base64 de exatamente 32 bytes. É a chave mestra atual das fotos, das exportações e do texto livre de saúde (migração 031). |
| `PHOTO_LINK_SECRET` | 32 caracteres ou mais. A API deriva dele uma chave por finalidade (foto, exportação). |
| `WEB_BASE_URL` | Precisa começar com `https://`. |
| `PRIVACY_CONTACT_EMAIL` | E-mail do encarregado de dados. Sem ele, o módulo de privacidade não sobe. |
| `OPENROUTER_API_KEY`, `AI_MODEL_WEEK` | Obrigatórias porque `AI_PROVIDER=fake` é proibido em produção. |
| `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | Obrigatórias porque `STORAGE_DRIVER=disk` é proibido em produção. |
| `PDF_SHARED_SECRET` | Obrigatória porque `PDF_DRIVER=fake` é proibido em produção. |

Valores proibidos em produção: `COOKIE_SECURE=false`, `AI_PROVIDER=fake`, `STORAGE_DRIVER=disk`, `PDF_DRIVER=fake` e `MAIL_DRIVER=file`.

## Destinos externos em produção

A API envia chave, senha ou corpo assinado para estes endereços. Em produção, ela confere o destino na partida.

| Variável | Regra em produção |
|---|---|
| `AI_BASE_URL` | Precisa ser `https` com o host `openrouter.ai`, sem usuário nem senha no endereço. A chave da IA vai no cabeçalho de todo pedido para esse destino. O padrão `https://openrouter.ai/api/v1` já cumpre a regra. |
| `S3_ENDPOINT` | Opcional. Quando definida, precisa ser `https`. Sem ela, a API usa o endereço padrão do S3 da região. |
| `PDF_BASE_URL` | Precisa ser `https`. A API aceita `http` só em dois casos: nome de serviço interno sem ponto (por exemplo `http://pdf:4312`, na rede interna dos contêineres) ou o próprio computador (`localhost`, `127.0.0.1`, `[::1]`). Endereço `http` com ponto no nome ou IP de outra máquina derruba a partida. Em produção, use `http://pdf:4312` pela rede interna sem saída para a internet (`docs/rede-pdf.md` e `deploy/compose.prod.example.yaml`). |

| `DATABASE_URL`, `OPS_DATABASE_URL` | Precisam de `sslmode=require`, `sslmode=verify-ca` ou `sslmode=verify-full`. A API aceita a URL sem TLS só quando o host é interno: nome de serviço sem ponto (por exemplo `db`) ou o próprio computador (`localhost`, `127.0.0.1`, `[::1]`). `OPS_DATABASE_URL` só é conferida quando definida. O comando `migrator` copia `MIGRATION_DATABASE_URL` em `DATABASE_URL`, então a mesma regra vale para ela. |

Fora de produção, nenhuma destas regras vale: os testes usam o servidor falso local e o banco local sem TLS.

## Versão do aviso de privacidade

`PRIVACY_NOTICE_VERSION` é o número que a rota pública `GET /v1/privacy/notice` mostra. O padrão é `2`. O valor precisa ser igual à maior versão do texto `privacy` na tabela `consent_texts`, que hoje é 2 (migração `202701010033_aviso_v2`). Se o `.env` do servidor ainda tiver `PRIVACY_NOTICE_VERSION=1`, apague a linha ou escreva `2`.

O que mudou da versão 1 para a 2: o aviso passou a dizer que o Evo Training é só para maiores de 18 anos, a explicar o envio da foto da refeição para análise por IA fora do Brasil, a dizer por quanto tempo cada tipo de dado fica guardado e a mostrar os direitos do treinador e do administrador. O dono decidiu que todos aceitem de novo. Por isso a migração publica a versão 2 do aviso e das seis autorizações. Quem aceitou só a versão 1 vê o aviso pendente (`termsPending`), e as autorizações da versão 1 ficam vencidas (`stale`): a API responde `CONSENT_REQUIRED` até o novo aceite. As decisões da versão 1 não são apagadas e ficam como prova do aceite anterior.

## Reserva de custo da IA

`AI_EST_WEEK_MICRO` e `AI_EST_MEAL_MICRO` são a reserva por pedido, em milionésimos de dólar. O mínimo é 1. Com 0, a API não sobe.

## Rotação da chave mestra (opcionais)

| Variável | Regra |
|---|---|
| `PHOTO_MASTER_KEY_VERSION` | Versão da `PHOTO_MASTER_KEY`, de 1 a 32767. Padrão: 1. |
| `PHOTO_MASTER_KEYS_OLD` | Chaves anteriores, no formato `<versão>:<base64 de 32 bytes>`, separadas por vírgula. Servem só para abrir. Não pode repetir a versão atual. |

Sem as duas variáveis, o anel tem só a versão 1, como antes. Cada foto e cada exportação guardam a versão da chave que embrulhou a sua chave de dado.

Passos para trocar a chave:
1. Gere a chave nova (32 bytes em base64).
2. Mova a chave atual para `PHOTO_MASTER_KEYS_OLD` com a versão dela, por exemplo `1:<chave antiga>`.
3. Ponha a chave nova em `PHOTO_MASTER_KEY` e a versão seguinte em `PHOTO_MASTER_KEY_VERSION`, por exemplo `2`.
4. Reinicie a API e o trabalhador. As fotos e exportações novas saem na versão nova; as antigas continuam abrindo.
5. Rode `npm run cli -- keys:rewrap`. O comando embrulha de novo as chaves de dado das fotos e das exportações. O arquivo guardado não é lido nem decifrado. O texto livre de saúde não tem chave de dado: o comando abre cada valor com a versão gravada e cifra de novo com a versão atual, na memória da API.
6. O comando mostra quantas linhas mudaram e sai com 1 se alguma chave não abriu. Nesse caso, confira se falta alguma versão em `PHOTO_MASTER_KEYS_OLD` e rode de novo.
7. Só tire a chave antiga de `PHOTO_MASTER_KEYS_OLD` depois de uma rodada com 0 falha.

Limite: para fotos e exportações, o comando percorre só as equipes ativas. Equipe desativada fica com a versão antiga até voltar a ser ativa. Enquanto houver equipe desativada com fotos, mantenha a chave antiga no anel. O texto de saúde é cifrado de novo em todas as equipes, ativas e desativadas.

## Prazos de guarda (retenção)

O dono aprovou os prazos mínimos em 18/12/2026. O trabalho diário `ops.retention` aplica os prazos às 03:30 (horário de Brasília), em toda equipe, ativa ou desativada. Uma trava de sessão (`evo.ops.retention`) deixa uma execução por vez, e cada função tem 2 minutos por equipe, como a varredura de 5 minutos. Só o papel `worker` ou `all` roda o trabalho.

| Variável | Mínimo e padrão | O que o trabalho faz |
|---|---|---|
| `RETENTION_ACCESS_MONTHS` | 6 (Marco Civil, art. 15) | Apaga o registro de acesso (`access_ip_log`: IP, usuário e hora) mais antigo que o prazo. |
| `RETENTION_AUDIT_MONTHS` | 6 | Apaga a auditoria (`audit_log`) mais antiga que o prazo, também a do operador. Grava a ação `audit.retention` com quantas linhas saíram da equipe. |
| `RETENTION_INACTIVE_MONTHS` | 12 | Envia um aviso por e-mail, uma vez só, à conta sem atividade há mais que o prazo. A data do envio fica em `users.inactivity_notice_at`. |
| `RETENTION_INACTIVE_GRACE_DAYS` | 30 | Apaga a conta avisada há mais que o prazo e ainda sem atividade, pelo mesmo caminho do pedido do titular (rota 101). A auditoria grava `account.erase` com o ator `system` e `reason: inactive`. |
| `RETENTION_PROOF_YEARS` | 5 | Apaga a prova de aceite (`consents`, `terms_acceptances`) da conta apagada há mais que o prazo, com o pedido de apagamento e o marcador da conta. |

Valor menor que o mínimo derruba a partida. Valor vazio vale o padrão. O banco também corta no mínimo legal: as funções `gate_retention_*` nunca apagam IP ou auditoria com menos de 6 meses nem aceite de conta apagada há menos de 5 anos.

Atividade é o login ou o uso da API autenticada (no máximo uma marca a cada 5 minutos em `users.last_active_at`). Atividade depois do aviso cancela o apagamento. O registro de incidente fica fora do banco por 5 anos (`docs/incidente.md`, seção 6).

O que o operador acompanha no registro de log (só contagens, nunca id, e-mail ou IP):
- `RETENTION result=DONE ms=... ran=... failed=...`: fim de cada execução. `failed` maior que 0 vem com `errorCode=SWEEP_FAILED` ou `SWEEP_TIMEOUT` e o nome da função.
- `RETENTION alert=LAST_ADMIN_INACTIVE count=N`: há N contas paradas que são o último administrador da equipe. Elas não recebem aviso nem são apagadas. Fale com a equipe e, se preciso, convide um novo administrador (`docs/papeis-e-saida.md`, seção 3).
- `RETENTION errorCode=MAIL_FAILED count=N`: N avisos não saíram. A data do aviso não é gravada, e o trabalho tenta de novo no dia seguinte. O prazo de 30 dias só conta a partir do envio.

O proxy reverso e o provedor também guardam registro com IP. Configure a rotação desses registros para 6 meses, o mesmo prazo do registro de acesso.

## Texto livre de saúde cifrado (migrações 031 e 032)

Nenhuma variável nova. A API deriva, de cada versão de `PHOTO_MASTER_KEY` e de `PHOTO_MASTER_KEYS_OLD`, uma chave própria para o texto de saúde (HKDF-SHA256). A chave do texto nunca é a mesma das fotos. Trocar `PHOTO_MASTER_KEY` troca também a chave do texto, e `keys:rewrap` cobre o texto.

Campos cifrados: `injuries.note`, `pain_alerts.note`, `workout_sessions.note`, `meals.description` e `meal_analyses.foods`. Cada valor leva a versão da chave e fica preso à tabela, à coluna, à equipe e ao id da linha: copiado para outra linha, ele não abre e a leitura falha com erro 500.

Ordem num banco com dado: `prisma migrate deploy` (a 031 entra e a 032 para), `prisma migrate resolve --rolled-back 202701010032_s6_health_text_drop`, `npm run cli -- health:encrypt-backfill` (precisa sair com 0), `prisma migrate deploy` de novo. Num banco vazio, um `prisma migrate deploy` basta. O passo a passo e a volta estão em `docs/rollback.md`, seção 11.
