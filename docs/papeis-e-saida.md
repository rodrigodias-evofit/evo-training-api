# Papéis e saída de usuários

Este documento lista os papéis do produto e o que fazer quando uma pessoa sai da equipe ou do projeto.
Cada afirmação sobre o produto cita o código ou o teste que a prova. O que fica fora do produto está na última seção, pendente do dono.

## 1. Papéis do produto
Cada usuário pertence a uma equipe. O papel é guardado em `users.is_admin`, `users.is_coach` e `users.is_athlete`.
- **Administrador**: cuida da equipe. Só ele lista e altera usuários (rotas 17 e 18, `GET` e `PATCH /v1/team/users`), cria e revoga convites (`/v1/team/invites`), troca o treinador de um aluno (rota 23, `PUT /v1/team/athletes/{athleteId}/coach`) e lê a auditoria da equipe (rotas 25 e 26). As rotas de usuários e convites têm `@Roles('admin')` (`src/modules/identity/api/team-users.controller.ts`, `team-invites.controller.ts`).
- **Treinador**: monta e aprova as semanas e acompanha os alunos vinculados a ele. Dado de saúde do aluno só aparece com a autorização do aluno, e cada leitura fica na auditoria.
- **Aluno**: treina, registra resultados e decide as próprias autorizações. O papel de aluno é fixo: tentar dar ou tirar papel de um aluno responde `ROLE_INVALID` (`src/modules/identity/app/team-users.service.ts:51`).
Uma pessoa pode ser administrador e treinador ao mesmo tempo. Todo usuário que não é aluno precisa ter ao menos um dos dois papéis (`ROLE_INVALID`, linha 54 do mesmo arquivo).

## 2. Desativar um usuário (rota 18)
O administrador desativa com `PATCH /v1/team/users/{userId}` e o corpo `{"status": "disabled"}` (`src/modules/identity/app/team-users.service.ts:41-82`). Na mesma transação, o código:
- revoga todas as sessões abertas do usuário, com o motivo `disabled` (linha 75). A requisição seguinte com o token antigo responde 401;
- grava a ação `user.disable` na auditoria, com `{"to": "disabled"}` (linha 76).
Depois disso:
- o login recusa a conta: usuário `disabled` conta como inexistente (`src/modules/identity/app/login.service.ts:56`);
- o pedido de nova senha não envia e-mail (`src/modules/identity/app/password-reset.service.ts:47`), e um código pedido antes da desativação responde 410;
- um link de foto emitido antes da desativação deixa de abrir, porque a guarda do link só carrega usuário `active` (`src/modules/identity/app/actor-loader.ts:21`);
- nada é apagado. O treinador desativado mantém os vínculos com os alunos (decisão L-95). O administrador troca o treinador de cada aluno pela rota 23 quando quiser.
O que a desativação não faz:
- não revoga os convites que a pessoa criou. O aceite do convite não confere a situação de quem o criou. O administrador revoga cada convite pendente com `DELETE /v1/team/invites/{inviteId}`; sem isso, o convite vale até vencer (72 horas);
- não troca segredo nenhum. Se a pessoa conhecia uma chave do ambiente, siga a troca de segredos de `docs/incidente.md`.
Reativar (`{"status": "active"}`) devolve o acesso. A pessoa precisa entrar de novo, porque as sessões antigas continuam revogadas. A reativação também grava `user.disable`, com `{"to": "active"}`.

Testes que provam a revogação:
- `test/integration/last-admin.spec.ts`, "desativar revoga as sessões do alvo (a seguinte dá 401) e grava user.disable; reativar também grava";
- `test/integration/session-revoke.spec.ts`, "desativar o usuário devolve AUTH_REQUIRED na seguinte";
- `test/integration/password-reset.spec.ts`, "e-mail de usuário desativado, malformado ou vazio responde igual e não envia nada" e "usuário desativado depois do pedido: confirmar devolve 410 e a senha fica como estava";
- `test/media/photo-link.spec.ts`: a URL emitida para o treinador vinculado responde 404 depois que o treinador é desativado.

## 3. Tirar o último administrador
O código impede: a equipe precisa de ao menos um administrador ativo depois de cada mudança. Desativar ou tirar o papel do último administrador responde 409 `LAST_ADMIN`, e nada muda (`src/modules/identity/app/team-users.service.ts:57-60`). Duas mudanças ao mesmo tempo viram fila, porque o código trava os administradores ativos antes de ler o alvo.
Testes: `test/integration/last-admin.spec.ts`, bloco "critério 7: LAST_ADMIN".
Ordem para trocar o administrador:
1. O administrador que sai dá o papel de administrador a outra pessoa da equipe (rota 18, `{"roles": {"admin": true}}`), ou convida um novo administrador.
2. O novo administrador entra e confere que vê a lista de usuários.
3. O novo administrador desativa a conta de quem saiu (seção 2) e revoga os convites pendentes dela.
Se o único administrador saiu sem passar o papel, o operador envia um convite de administrador para a equipe com `npm run cli -- team:invite-admin --team <id da equipe> --admin-email <e-mail>`. Depois do aceite, o novo administrador segue o passo 3. Não há comando do operador para desativar um usuário: até o aceite, a conta antiga continua ativa.
Conta parada (trabalho diário `ops.retention`): o administrador e o treinador seguem a mesma regra do aluno. Sem uso por 12 meses, a pessoa recebe um aviso por e-mail; 30 dias depois, sem uso novo, a conta é apagada. A exceção é o último administrador: se a equipe não tem outro administrador ativo, a conta dele não recebe aviso nem é apagada, e o registro de log mostra `RETENTION alert=LAST_ADMIN_INACTIVE count=N` para o operador. O operador fala com a equipe e, se for o caso, convida um novo administrador com `team:invite-admin`. Os alunos de um treinador apagado continuam ligados ao marcador "Usuário apagado" até o administrador trocar o treinador (rota de troca de vínculo).

## 4. Fora do produto: pendente do dono
O produto não controla os acessos abaixo. A lista de quem tem cada acesso e o passo de retirada ficam a definir pelo dono:
- GitHub: membros da organização e dos repositórios, chaves SSH, tokens pessoais e segredos do CI;
- servidor: acesso SSH, painel do provedor e contas do sistema operacional;
- provedor de IA: membros da conta e a chave `OPENROUTER_API_KEY`;
- armazenamento: usuários do provedor e as chaves `S3_ACCESS_KEY_ID` e `S3_SECRET_ACCESS_KEY`;
- banco de dados em produção: senhas dos papéis `app`, `evo_ops` e `evo_migrator`;
- cofre de segredos e cópias de segurança, inclusive `PHOTO_MASTER_KEY`;
- e-mail do encarregado: se quem sai é o encarregado, troque `PRIVACY_CONTACT_NAME` e `PRIVACY_CONTACT_EMAIL` e o contato de `SECURITY.md`.
Quando a pessoa conhecia um segredo, troque-o na ordem de `docs/incidente.md`, seção 2.
