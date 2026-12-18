# Versão v0.7.0 | 18/12/2026 | Sprint 6, evolução, direitos do titular e fechamento

Produção e lojas: só com aprovação do dono. Esta versão fecha a primeira versão completa para teste. A `v1.0.0-rc.1` não nasce aqui.

## Lista de saída

| Item | Estado | Prova |
|---|---|---|
| Peso e medidas, com gráfico e diferença; o treinador vê só com (a) e (f) | feito | HIST-ET-025, testes da API, web e aplicativo |
| Álbum de evolução: frente, lado e costas, comparação lado a lado, apagar some na hora | feito | HIST-ET-026 |
| Estimativa de gordura sempre "recurso desligado"; o aplicativo não mostra o botão | feito | `bodyfat-off.spec.ts` |
| Exportar dados com senha, link de 48 h | feito | `test/privacy/export*.spec.ts`, ciclo completo passo 7 |
| Apagar a conta com senha; autorizações e auditoria ficam só com identificador (L-8) | feito | `test/privacy/erase*.spec.ts`, ciclo completo passo 8 |
| Histórico de quem abriu dados de saúde e fotos | feito | `test/privacy/access-history.spec.ts` |
| Uso de IA do mês para o administrador, aviso em 80%, CSV da auditoria | feito | `audit-csv.spec.ts`, web `ai-usage.spec.ts` |
| Ciclo completo com duas equipes, 0 linha cruzada | feito | `test/e2e/full-cycle.e2e.spec.ts` |
| Seis autorizações revogadas: saúde recusa, treino e WOD seguem | feito | `test/e2e/consents-revoked.e2e.spec.ts`, aplicativo `e2e/consents-revoked.spec.ts` |
| Manifesto de rotas de saúde completo | feito | `test/consent/consent-revoke.spec.ts` (varre todas as rotas; manifesto único da HIST-ET-010, L-25) |
| Carga (TP-15) | feito | `docs/loadtest.md`: leitura p95 86 ms, escrita p95 239 ms, 0 erro 5xx, 0 dado cruzado |
| PDF: semana em até 30 s e WOD em até 10 s, sem rede | feito | repositório PDF, `docs/desempenho.md`: semana 0,6 s, WOD 0,3 s |
| Volta de versão sem perda de dado dos alunos | feito | `scripts/verificar --rollback` (saída abaixo) |
| Reaplicar apagamentos depois de restaurar cópia antiga | feito | `scripts/__tests__/reapply-erasures.spec.mjs`, `docs/rollback.md` |
| Acessibilidade | lista honesta | `docs/a11y-checklist.md`: os 4 fluxos ficam "pendente de pessoa" no leitor de tela |
| Incidente | feito | `docs/incidente.md`: prazo de 3 dias úteis, conferir no Diário Oficial |

## Não feito

Não foi feito ou não foi medido nesta versão:
- Leitor de tela (VoiceOver e TalkBack). Os 4 fluxos ficam "pendente de pessoa".
- Aparelho físico, iOS e Android: o aplicativo instalado, a câmera real e o banco cifrado no aparelho (TP-8). Os testes usaram a versão de navegador.
- Armazenamento S3 ou MinIO real. Os testes usaram o disco local.
- Chamada real de IA, inclusive a análise de refeição com foto. Nenhuma chamada real foi feita.
- Estimativa de gordura: fica desligada (sempre 403 FEATURE_DISABLED).
- Revisão jurídica dos textos (termos, aviso de privacidade, autorizações).
- A imagem Docker da API e da web não foi construída nesta versão.
- O limite de pedidos vale por instância. Com várias instâncias, ele não é somado.
- Medida ou refeição apagada em outro aparelho não some do aparelho que já a tinha (falta marca de apagamento).
- A tela de uso de IA mostra o gasto por tipo, não por dia (o contrato não tem o campo por dia).
- Nenhum item foi cortado pela ordem da L-20: o CSV da auditoria e a separação Rx e escalado entraram.

## Decisões do dono

Dependem do dono, antes de produção:
- Aprovar produção e lojas.
- Voltar os quatro repositórios para privados.
- Nome, ícone e logotipo.
- Textos legais e o contrato com o provedor de IA; nome e contato do encarregado de dados (`PRIVACY_CONTACT_EMAIL`).
- Revisar os 120 exercícios do catálogo.
- Servidor, domínio e e-mail (SMTP real).
- Contas Expo, Apple e Google.
- Teste em aparelho real, com leitor de tela e TP-8.
- Limite de gasto da IA real e uma chamada real com imagem de teste, antes de ligar a análise.

## Saída dos comandos

Rodado em 18/12/2026 no MacBook Air M1 de 8 GB, no `main` dos quatro repositórios.

```
$ scripts/verificar --rollback
rollback-check: v0.7.0 -> v0.6.0 (carimbos 202701010027 -> 202701010024)
tabelas conferidas: 56; tabelas novas que precisam sumir: public.body_measurements, public.deletion_requests, public.export_requests
public.export_requests | existia | sumiu no down, voltou vazia no up | ok
rollback-check: ok
verificar --rollback: ok

$ node scripts/scan-secrets.mjs
scan-secrets: ok

$ yarn npm audit --severity critical   (API, web e aplicativo)
➤ YN0001: No audit suggestions   (nos três)

$ uvx pip-audit -r <dependências travadas do PDF> --no-deps   (repositório PDF, 77 pacotes)
No known vulnerabilities found

$ .squad/verificar-nomes.sh .   (API, web, aplicativo e PDF)
LIMPO   (nos quatro)
```

Testes do fechamento (verificação local e GitHub verdes no `main`):
- API: 2.467 testes com banco e 1.248 rápidos; carga TP-15 em `docs/loadtest.md`.
- Web: 809 testes e 268 no navegador; build verde.
- Aplicativo: 757 testes e 71 no navegador; exportação Android e web verdes.
- PDF: 718 testes no contêiner sem rede; tempos em `docs/desempenho.md` do repositório PDF.
