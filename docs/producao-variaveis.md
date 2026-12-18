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
| `PDF_BASE_URL` | Precisa ser `https`. A API aceita `http` só em dois casos: nome de serviço interno sem ponto (por exemplo `http://pdf:4312`, na rede interna dos contêineres) ou o próprio computador (`localhost`, `127.0.0.1`, `[::1]`). Endereço `http` com ponto no nome ou IP de outra máquina derruba a partida. |

| `DATABASE_URL`, `OPS_DATABASE_URL` | Precisam de `sslmode=require`, `sslmode=verify-ca` ou `sslmode=verify-full`. A API aceita a URL sem TLS só quando o host é interno: nome de serviço sem ponto (por exemplo `db`) ou o próprio computador (`localhost`, `127.0.0.1`, `[::1]`). `OPS_DATABASE_URL` só é conferida quando definida. O comando `migrator` copia `MIGRATION_DATABASE_URL` em `DATABASE_URL`, então a mesma regra vale para ela. |

Fora de produção, nenhuma destas regras vale: os testes usam o servidor falso local e o banco local sem TLS.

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

## Texto livre de saúde cifrado (migrações 031 e 032)

Nenhuma variável nova. A API deriva, de cada versão de `PHOTO_MASTER_KEY` e de `PHOTO_MASTER_KEYS_OLD`, uma chave própria para o texto de saúde (HKDF-SHA256). A chave do texto nunca é a mesma das fotos. Trocar `PHOTO_MASTER_KEY` troca também a chave do texto, e `keys:rewrap` cobre o texto.

Campos cifrados: `injuries.note`, `pain_alerts.note`, `workout_sessions.note`, `meals.description` e `meal_analyses.foods`. Cada valor leva a versão da chave e fica preso à tabela, à coluna, à equipe e ao id da linha: copiado para outra linha, ele não abre e a leitura falha com erro 500.

Ordem num banco com dado: `prisma migrate deploy` (a 031 entra e a 032 para), `prisma migrate resolve --rolled-back 202701010032_s6_health_text_drop`, `npm run cli -- health:encrypt-backfill` (precisa sair com 0), `prisma migrate deploy` de novo. Num banco vazio, um `prisma migrate deploy` basta. O passo a passo e a volta estão em `docs/rollback.md`, seção 11.
