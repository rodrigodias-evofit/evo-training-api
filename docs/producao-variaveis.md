# Variáveis de produção da API

Com `NODE_ENV=production`, a API confere as variáveis na partida (`src/platform/config/config.schema.ts`). Se faltar uma obrigatória ou houver um valor proibido, a API não sobe. A mensagem de erro diz o nome da variável e nunca o valor.

## Obrigatórias em produção

| Variável | Regra |
|---|---|
| `TRUST_PROXY` | Precisa estar escrita: `true` ou `false`. Use `true` quando a API fica atrás de um proxy reverso que grava `X-Forwarded-For`. Use `false` quando o pedido chega direto. Sem o valor escrito, a API não sobe. |
| `WEB_SHARED_SECRET` | 32 bytes ou mais, igual na web e na API (L-81). |
| `PHOTO_MASTER_KEY` | Base64 de exatamente 32 bytes. É a chave mestra atual das fotos e das exportações. |
| `PHOTO_LINK_SECRET` | 32 caracteres ou mais. A API deriva dele uma chave por finalidade (foto, exportação). |
| `WEB_BASE_URL` | Precisa começar com `https://`. |
| `PRIVACY_CONTACT_EMAIL` | E-mail do encarregado de dados. Sem ele, o módulo de privacidade não sobe. |
| `OPENROUTER_API_KEY`, `AI_MODEL_WEEK` | Obrigatórias porque `AI_PROVIDER=fake` é proibido em produção. |
| `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | Obrigatórias porque `STORAGE_DRIVER=disk` é proibido em produção. |
| `PDF_SHARED_SECRET` | Obrigatória porque `PDF_DRIVER=fake` é proibido em produção. |

Valores proibidos em produção: `COOKIE_SECURE=false`, `AI_PROVIDER=fake`, `STORAGE_DRIVER=disk`, `PDF_DRIVER=fake` e `MAIL_DRIVER=file`.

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
5. Rode `npm run cli -- keys:rewrap`. O comando embrulha de novo só as chaves de dado das fotos e das exportações. O conteúdo guardado não é lido nem decifrado.
6. O comando mostra quantas linhas mudaram e sai com 1 se alguma chave não abriu. Nesse caso, confira se falta alguma versão em `PHOTO_MASTER_KEYS_OLD` e rode de novo.
7. Só tire a chave antiga de `PHOTO_MASTER_KEYS_OLD` depois de uma rodada com 0 falha.

Limite: o comando percorre só as equipes ativas. Equipe desativada fica com a versão antiga até voltar a ser ativa. Enquanto houver equipe desativada com fotos, mantenha a chave antiga no anel.
