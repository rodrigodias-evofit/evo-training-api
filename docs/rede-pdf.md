# Como a API chama o serviço de PDF em produção

O serviço de PDF desenha os PDFs da semana e do WOD. Ele não precisa da internet: as fontes vêm dentro da imagem, e o `scripts/verificar` do PDF já roda os testes num contêiner sem rede (`--network none`).
Por isso o serviço de PDF fica numa rede Docker interna, sem saída para a internet e sem porta aberta para fora.
O arquivo `deploy/compose.prod.example.yaml` mostra só essa ligação: `api`, `worker`, `pdf` e a rede interna.

## Desenho

```
internet ── proxy ── api ─────────── (rede saida) ─── banco, armazenamento, IA
                                                  │
                     worker ── (rede saida) ──────┘
                        │
                  (rede pdf-interna, internal: true)
                        │
                       pdf   (sem porta publicada, sem saída para a internet)
```

- A rede `pdf-interna` tem `internal: true`. O Docker não cria rota para fora nessa rede. Os contêineres dela só falam entre si.
- O `pdf` está só na `pdf-interna`. Ele não tem `ports:`. Nenhum pedido de fora chega nele.
- O `worker` está nas duas redes. Ele chama o PDF pela `pdf-interna` e fala com o banco, o armazenamento e a IA pela `saida`.
- A `api` está só na `saida`. Com `EVO_ROLE=api`, a API só põe o trabalho `pdf.render` na fila. Quem chama o PDF é o trabalhador (`src/modules/pdf/app/pdf-render.job.ts`). Se a API rodar com `EVO_ROLE=all`, ponha a API também na `pdf-interna`.

## Variáveis

| Variável | Valor | Onde |
|---|---|---|
| `PDF_DRIVER` | `http` | `api` e `worker` |
| `PDF_BASE_URL` | `http://pdf:4312` | `api` e `worker` |
| `PDF_SHARED_SECRET` | 32 bytes ou mais, o mesmo valor nos três | `api`, `worker` e `pdf` |

`PDF_BASE_URL` com `http` passa na conferência de produção porque `pdf` é nome de serviço interno, sem ponto (`docs/producao-variaveis.md`).
O tráfego entre o trabalhador e o PDF não é cifrado, mas fica dentro da rede interna do Docker. Cada pedido leva a assinatura HMAC com `PDF_SHARED_SECRET`, e o PDF recusa pedido sem assinatura válida.

## Proteções do contêiner `pdf`

- `read_only: true`: o sistema de arquivos da imagem é somente leitura.
- `tmpfs: /tmp` (64 MB, `noexec`, `nosuid`): a única pasta gravável, para o cache de fontes.
- `mem_limit: 768m` e `memswap_limit: 768m`: o mesmo limite que o `scripts/verificar` do PDF usa nos testes.
- `pids_limit: 128`, `cap_drop: [ALL]` e `no-new-privileges`.
- A imagem já roda com o usuário sem privilégio `10001` e tem `HEALTHCHECK` em `/healthz`.

## Ensaio registrado

Data: 2026-12-18. Feito neste Mac com o próprio `deploy/compose.prod.example.yaml` (projeto `evo-w121`), a imagem `evo-training-pdf:dev` e um `PDF_SHARED_SECRET` sorteado.
Tudo o que o ensaio criou foi apagado no fim.

Saída real:
```
docker compose config: ok
contêiner evo-w121-pdf-1: healthy
rede evo-w121_pdf-interna internal=true
redes do pdf: evo-w121_pdf-interna
portas publicadas: {} / 0 linhas em docker port
read-only: true; memória: 768 MB; tmpfs: {"/tmp":"rw,noexec,nosuid,size=64m"}; cap_drop: ["ALL"]
GET http://pdf:4312/healthz -> 200 {"ok":true}        (outro contêiner na mesma rede, imagem da API)
POST /v1/render/week -> 200                            (pedido assinado com o exemplo contract/examples/week-dense.json)
DNS example.com -> bloqueado: Temporary failure in name resolution
TCP 1.1.1.1:443 -> bloqueado: [Errno 101] Network is unreachable
HTTPS https://example.com -> bloqueado: Temporary failure in name resolution
controle, mesma imagem numa rede comum: TCP 1.1.1.1:443 -> alcançou
touch /app/teste: Read-only file system; /tmp gravável (tmpfs)
GET 127.0.0.1:4312/healthz a partir do Mac -> sem conexão
```
O controle mostra que o teste percebe a saída para a internet quando ela existe. Na rede interna, a saída não existe.
O desenho real de uma semana mostra que o PDF funciona com a raiz somente leitura e só o `/tmp` gravável.
O ensaio não subiu a `api` nem o `worker` do arquivo: ele usou um contêiner da imagem da API para chamar o PDF.
