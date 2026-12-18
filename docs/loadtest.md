# Resultado das medições de carga

Cada medição vale para a máquina em que rodou. Uma máquina de desenvolvimento não representa produção: o ambiente de produção pode diferir.
Quem roda a medição acrescenta uma seção nova aqui, com a data, a máquina, o comando e a saída. Os limites não mudam para o resultado passar.

## TP-15 (HIST-ET-028), 18/12/2026

- Máquina: MacBook Air M1 com 8 GB de RAM, PostgreSQL de teste no contêiner `evo-training-db`, API própria do script (`node dist/main.js`) na mesma máquina.
- Comando: `heavy node scripts/loadtest.mjs tp15`, sozinho na fila `heavy`. Outros agentes estavam abertos na máquina, mas nenhum outro comando pesado rodou ao mesmo tempo.
- Dados (`scripts/seed-load.mjs`, `seedTp15`, banco descartável `evo_load`): 20 equipes, 2.000 alunos, 20 treinadores, 50.000 sessões de histórico e 1.000.000 de séries em `workout_sets`. A gravação levou 61 s.
- Carga: login real (rota 1) de 20 treinadores e 200 alunos; 60 s com 20 conexões; leituras (offline-pack, sessões, refeições, `/v1/me`) e escritas (`POST /v1/sync/batch` com 5 séries novas e `Idempotency-Key`).
- Ritmo: cada usuário manda no máximo um pedido a cada 600 ms (100 por minuto, abaixo do limite de 120 por minuto por token) e tem um IP próprio. Por isso nenhum 429 é esperado.

| Grupo | Pedidos | Erros | p50 | p95 | p99 | Máximo | Limite do p95 |
|---|---|---|---|---|---|---|---|
| Leitura | 10.081 | 0 | 54 ms | 86 ms | 112 ms | 196 ms | 500 ms |
| Escrita | 3.209 | 0 | 185 ms | 239 ms | 298 ms | 370 ms | 800 ms |

- Total: 13.290 pedidos em 60 s (221 por segundo), todos com 200.
- Respostas 5xx: 0. Respostas 429: 0. Taxa de erro: 0.
- Dado cruzado: 0. O script conferiu cada UUID das respostas: os ids gravados por ele e, no fim, 44.475 ids procurados no banco.
- Código de saída: 0. Todos os limites da TP-15 foram cumpridos nesta máquina.
- As leituras foram 76% dos pedidos. O sorteio pede 80%; a diferença não foi investigada.
