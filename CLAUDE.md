# Evo-Training · API

O serviço usa NestJS, PostgreSQL e Prisma. O README descreve a configuração. Se a pasta de trabalho tiver um arquivo `../RETOMADA.md`, consulte-o para saber qual ambiente está em uso.

## Fluxos que cruzam os repositórios

- O treinador prescreve `restSec` por exercício. O intervalo aceita de 1 a 3600 segundos ou nulo. A migração `202701010034_week_rest` cria `week_items.rest_sec`. Confira o rascunho, a publicação e a resposta que o aluno recebe.
- O convite de aluno oferece `equipmentOptions`. O aceite grava `equipment` na mesma transação da conta, por meio de `InviteAcceptedBus`. As versões anteriores do app podem omitir esse campo.
- O aluno altera a própria lista em `PUT /v1/athletes/me/preferences`. Omitir a lista preserva a seleção. Enviar uma lista vazia indica treino com peso corporal. A alteração preserva a ficha do treinador e a preferência do quadro.
- A aprovação enfileira o PDF da semana. O treinador pode solicitar outra geração pelo POST da versão. O aluno consulta e baixa pelo GET. O navegador precisa ler `Content-Disposition` nas origens permitidas. O script `scripts/demo-seed.mjs` solicita os PDFs ausentes da equipe de exemplo no banco de testes.

## Verificação

Mantenha o isolamento entre equipes, as verificações de vínculo e os limites dos módulos. A fonte do contrato é `scripts/openapi-build.mjs`. Confira com `node scripts/openapi-build.mjs --check`. Após mudar o contrato, sincronize os tipos nos dois clientes e confira os esquemas de PDF em ambos os serviços.

Neste Mac, use a fila `heavy` para cada comando pesado. Execute só os testes pertinentes com até dois processos. Para equipamentos, cubra `test/integration/invites.integration.spec.ts` e `test/athletes/equipment.spec.ts`. Para downloads, cubra `test/e2e/health.e2e.spec.ts` e `test/pdf/pdf-routes.spec.ts`.
