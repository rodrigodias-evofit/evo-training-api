# Desenvolvimento seguro

Esta política vale para todo computador que trabalha neste repositório, de pessoa ou de agente de IA.

## Código de terceiros

- Um repositório de terceiros (exemplo, modelo, biblioteca baixada para estudo) só é aberto, instalado ou executado dentro de um contêiner ou de uma máquina virtual.
- Esse contêiner ou essa máquina virtual não tem credencial: nada de chave SSH, token do GitHub, `.env`, `.dev/secrets.env`, chave de nuvem nem pasta pessoal montada.
- A instalação de dependências não roda script de instalação. Nos repositórios JavaScript, o `.yarnrc.yml` já tem `enableScripts: false`.
- Um pacote só entra no projeto depois de passar pela revisão e pela auditoria de dependências do CI.

## Agentes de IA

- O agente de IA é iniciado só dentro da pasta do projeto, nunca na pasta pessoal nem na raiz do disco.
- O agente não lê `.env`, `.dev/secrets.env`, chave privada nem credencial de outro serviço.
- Mudanças em `AGENTS.md`, `CLAUDE.md`, `.claude/`, `.cursor/`, `.vscode/`, `.mcp.json`, `.devcontainer/` e `.github/` passam pela revisão do dono (`.github/CODEOWNERS`).
- O agente não faz `git push`, implantação nem publicação sem pedido do dono.

## Se algo der errado

- Se alguém suspeitar de código ou pacote malicioso, essa pessoa para o trabalho, tira a máquina da rede e avisa o dono.
- O dono troca as credenciais que estavam na máquina.
