# Política de segurança

Este documento diz como relatar uma falha de segurança do Evo Training e o que esperar depois do relato.
Ele vale para a API, a web, o aplicativo e o serviço de PDF.

## Como relatar
Envie o relato por e-mail ao encarregado pelo tratamento de dados: {PRIVACY_CONTACT_NAME}, {PRIVACY_CONTACT_EMAIL}.
O nome e o e-mail do encarregado são os mesmos das variáveis `PRIVACY_CONTACT_NAME` e `PRIVACY_CONTACT_EMAIL` do ambiente de produção. O contato final fica a definir pelo dono antes da publicação deste documento.
Não abra issue pública, pull request nem discussão aberta sobre a falha. O relato fica entre quem relata e a equipe até a correção.
Inclua no relato:
- o que a falha permite fazer;
- os passos para repetir, com a versão, a tela ou a rota;
- a data em que você achou a falha;
- um contato para resposta.
Não inclua no relato dado pessoal de outra pessoa. Se você viu um dado de terceiro, descreva o tipo do dado, sem copiá-lo.

## Prazo de resposta
Prazos propostos, a confirmar pelo dono antes da publicação:
- confirmação de recebimento: até 3 dias úteis;
- primeira avaliação (se é falha, a gravidade e o próximo passo): até 10 dias úteis;
- notícia da correção: a equipe avisa quem relatou quando a correção entrar em produção.
Quando a falha expõe dado pessoal, a equipe segue também `docs/incidente.md`. Esse procedimento tem prazo próprio de comunicação à ANPD e aos titulares.

## O que não fazer
- Não teste em produção. Use um ambiente próprio: a API sobe na sua máquina com `scripts/dev-up.sh`.
- Não acesse, copie, altere nem apague dado de outra pessoa. Se você chegar a um dado de terceiro por acidente, pare, não guarde o dado e conte no relato.
- Não faça teste de negação de serviço, envio em massa, engenharia social com a equipe ou com alunos, nem ataque físico.
- Não use a chave de outra pessoa nem uma chave achada no código ou no histórico.
- Não divulgue a falha antes da correção. A data da divulgação é combinada com a equipe.

## Versões cobertas
A última versão publicada (`RELEASES.md`). Versão anterior não recebe correção separada.

## Proteção a quem relata de boa-fé
A forma de proteção a quem relata de boa-fé e segue estas regras fica a definir pelo dono, com revisão jurídica.

## Desenvolvimento seguro
A política para computadores e agentes de IA que trabalham no código está em `docs/desenvolvimento-seguro.md`.
