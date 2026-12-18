# Procedimento de incidente de segurança

Este documento orienta quem cuida do Evo Training quando há suspeita ou confirmação de acesso indevido a dados pessoais.
Ele é um guia de trabalho. Quem decide o conteúdo final é a pessoa responsável pelo tratamento, com apoio jurídico.

## 1. O que é um incidente
Qualquer evento que exponha, perca, altere ou permita acesso indevido a dados pessoais. Exemplos: vazamento de banco, chave exposta, foto aberta por quem não podia, e-mail enviado à pessoa errada, aparelho perdido com sessão ativa, falha que mostra dado de uma equipe a outra.

## 2. Primeiros passos (as primeiras horas)
1. Quem percebe avisa a pessoa de plantão (contato no final) e anota hora, o que viu e como viu.
2. Conter: revogar as sessões da conta envolvida (o administrador marca o usuário como desativado na tela da equipe, rota 18, e isso revoga todas as sessões dele na requisição seguinte), desligar a chave do recurso envolvido (`npm run cli -- flag:set --key real_photo_ai --off` para a análise de refeição; as chaves válidas são `real_photo_ai` e `body_fat_estimate`; o comando usa o papel de banco `evo_ops`) e, para cortar a IA de uma equipe só, `npm run cli -- team:set-ai-limit` com limite zero, trocar a chave exposta (segredos de ambiente), isolar o servidor se preciso.
3. Preservar: copie os registros e a trilha de auditoria do período; não apague nada. Anote quem teve acesso.
4. Avaliar: quais dados, de quantas pessoas, de que tipo (dado de saúde e foto são sensíveis), se há risco ou dano relevante.

### Troca de segredos (ordem sugerida)

Troque a partir de uma máquina limpa. Se a máquina de desenvolvimento ou o executor do CI puder estar comprometido, preserve-o antes (não apague nada) e só depois revogue tokens.

| Ordem | Segredo | Como trocar | Efeito da troca |
|---|---|---|---|
| 1 | Senhas de banco (`app`, `evo_ops`, `evo_migrator`) | Trocar no banco e nas variáveis, reiniciar API e trabalhador | Conexões antigas caem |
| 2 | `OPENROUTER_API_KEY` | Revogar no provedor de IA e criar outra | Análises em curso falham e devolvem a reserva |
| 3 | `S3_ACCESS_KEY_ID` e `S3_SECRET_ACCESS_KEY` | Revogar no provedor de armazenamento e criar outra | Nenhum arquivo muda |
| 4 | `WEB_SHARED_SECRET` | Trocar na web e na API ao mesmo tempo | Pedidos da web falham até as duas subirem |
| 5 | `PDF_SHARED_SECRET` | Trocar na API e no serviço de PDF ao mesmo tempo | PDFs em geração falham e são refeitos |
| 6 | `PHOTO_LINK_SECRET` | Trocar e reiniciar a API | Links de foto (300 s) e de exportação em curso deixam de abrir |
| 7 | `PHOTO_MASTER_KEY` | Nova versão em `PHOTO_MASTER_KEY_VERSION`, a antiga em `PHOTO_MASTER_KEYS_OLD`, depois `npm run cli -- keys:rewrap` (passo a passo em `docs/producao-variaveis.md`) | Fotos e exportações continuam abrindo |
| 8 | Sessões | O administrador desativa cada conta envolvida (rota 18) | A pessoa entra de novo depois de reativada |

## 3. Avaliação de risco
Pergunte: o dado estava cifrado (foto e exportação estão)? Quem recebeu pode usá-lo? Há dado de saúde ou foto? A pessoa pode sofrer discriminação, constrangimento ou prejuízo? Se houver risco ou dano relevante aos titulares, a comunicação é obrigatória.

## 4. Prazos de comunicação
- Comunicar a Autoridade Nacional de Proteção de Dados (ANPD) e os titulares afetados em até 3 dias úteis do conhecimento do incidente, quando houver risco ou dano relevante. Conferir o prazo e o formulário vigentes no site da ANPD e no Diário Oficial da União antes de enviar, porque a regra pode mudar.
- Avisar os clientes controladores (as equipes de treino) o mais cedo possível, antes do prazo da ANPD.
- Canal oficial: a comunicação à ANPD é enviada pelo peticionamento eletrônico do SUPER.BR, com o formulário de comunicação de incidente de segurança vigente. Guarde o número do protocolo no registro (seção 6). Antes do primeiro incidente, o encarregado precisa ter o cadastro de usuário externo ativo no SUPER.BR.
- Comunicação complementar: quando a primeira comunicação sai sem todas as informações, as que faltam vão numa comunicação complementar, pelo mesmo canal e no mesmo processo. A Resolução CD/ANPD nº 15/2024 dá 20 dias úteis, contados da comunicação inicial. Conferir o prazo vigente da comunicação complementar antes de enviar, como no prazo principal.

## 5. O que dizer
A comunicação à ANPD e aos titulares informa: a descrição do incidente e dos dados envolvidos; os titulares afetados; as medidas técnicas e de segurança usadas; os riscos; os motivos de eventual demora; as medidas adotadas para reverter ou mitigar; o contato do encarregado. Use linguagem simples, sem culpa e sem termo técnico desnecessário.

## 6. Registro
Mantenha o registro do incidente por 5 anos, com: data e hora, quem relatou, descrição, dados e titulares afetados, medidas tomadas, comunicações enviadas (data, destinatário), causa raiz e ações para evitar repetição.
Onde fica o registro: numa pasta ou num sistema de acesso restrito, a definir pelo dono antes de usar em produção. Só o encarregado e o plantão técnico acessam. O registro não fica no repositório de código nem no servidor da aplicação, e é guardado por pelo menos 5 anos, mesmo quando a ANPD não for comunicada.
Modelo de registro:
- Identificador:
- Data e hora do conhecimento:
- Quem relatou:
- Resumo do que aconteceu:
- Dados e titulares afetados (número e tipo):
- Há dado sensível (saúde, foto)? sim / não
- Medidas de contenção (com data e hora):
- Avaliação de risco (resultado e quem decidiu):
- Comunicação à ANPD (data, protocolo) ou justificativa de não comunicar:
- Comunicação aos titulares (data, canal):
- Causa raiz:
- Ações para evitar repetição (responsável, prazo):

## 7. Depois do incidente
Revisão em até 10 dias úteis. Atualize o pré-mortem e os testes que deveriam ter pego o problema. Registre a lição no histórico do projeto.

## 8. Contatos
Plantão técnico: {PRIVACY_CONTACT_NAME}, {PRIVACY_CONTACT_EMAIL}.
Encarregado pelo tratamento de dados: preencher pelo dono antes de usar em produção. Sem estes contatos preenchidos, este procedimento não pode ser executado.
