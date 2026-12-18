# Lista de verificação de acessibilidade (v0.7.0)

Marque cada item com: "feito pelo agente (com prova)", "pendente de pessoa" ou "não se aplica".
Nada é marcado como feito sem prova.
Os leitores de tela e os aparelhos físicos exigem uma pessoa. Até lá, os itens deles ficam "pendente de pessoa".

## Verificações automáticas (prova: o teste indicado)
| Item | Prova | Estado |
| Toda tela do treinador cabe em 360 px sem rolagem horizontal | e2e/viewport-360.spec.ts | |
| Alvo de toque de 44 pontos nos controles principais | e2e/touch-targets.spec.ts (web e MOB) | |
| Todo campo tem rótulo | testes de tela de cada história | |
| Gráficos têm texto e tabela equivalentes | chart.spec.ts, metric-chart.spec.tsx | |
| Cor não é a única informação (estados e alertas têm texto) | testes de tela | |
| Contraste mínimo de 4,5:1 nos textos | verificação das cores do tema (script de contraste dos tokens) | |

## Quatro fluxos a testar com pessoa (leitor de tela e aparelho físico)
Para cada fluxo, registre: quem testou, aparelho, leitor de tela, data, resultado, problemas.
| Fluxo | Passos | Leitor de tela (iOS VoiceOver) | Leitor de tela (Android TalkBack) | Teclado (web) | Resultado |
| 1. Aluno registra uma série do treino (sem internet) | abrir o treino, marcar a série, ver o contador de pendentes | pendente de pessoa | pendente de pessoa | não se aplica | |
| 2. Aluno registra o resultado do WOD | abrir o WOD, informar tempo, salvar | pendente de pessoa | pendente de pessoa | não se aplica | |
| 3. Treinador monta e publica a semana (web, 360 px) | criar semana, editar item, aprovar, publicar | pendente de pessoa | não se aplica | pendente de pessoa | |
| 4. Aluno decide as autorizações (tela de autorizações) | abrir, ler o texto, ativar e revogar | pendente de pessoa | pendente de pessoa | não se aplica | |

## Problemas encontrados
(Registre: tela, o que ocorreu, gravidade, quem corrige.)

## Declaração
Esta lista não substitui uma auditoria de acessibilidade. O sistema não declara conformidade total.
