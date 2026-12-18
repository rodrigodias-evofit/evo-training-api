# Cópia de segurança do banco neste Mac

## Em poucas palavras

Todo dia às 03:00, este Mac faz uma cópia do banco do Evo Training.
A cópia sai trancada com uma senha (cifrada). Sem a senha, ninguém lê o arquivo.
A senha fica guardada no Chaveiro do macOS, o cofre de senhas que já vem no Mac.
O Mac guarda as 14 cópias mais novas e apaga as mais antigas.
As cópias ficam em `/Volumes/Dados/Backups/evo-training/`, com nomes como `2026-12-18_0300.dump.enc`.

As peças ficam em `scripts/backup/`:
- `backup.sh` faz a cópia, tranca o arquivo, confere se ele abre e apaga as cópias antigas;
- `restore.sh` destranca uma cópia e coloca os dados num banco que você indicar;
- `br.evotraining.backup.plist` é o modelo do agendamento diário das 03:00.

## O que esta cópia garante e o que ela não garante

- **Dado perdido no pior caso (RPO): até 24 horas.** A cópia é diária. Se o banco quebrar às 02:59, o que entrou desde as 03:00 do dia anterior se perde.
- **Tempo para restaurar (RTO): 13 segundos** no ensaio com o banco de desenvolvimento (seção "Ensaio registrado"). Um banco maior demora mais. Some o tempo de criar o banco novo e de apontar a API para ele (`docs/rollback.md`, seção 10).
- **O dado de saúde fica cifrado.** O arquivo é cifrado com AES-256 e uma chave derivada da senha (PBKDF2 com 600 000 rodadas). A senha nunca vai para arquivo, registro ou linha de comando.
- **O Mac precisa estar ligado, com a sua conta aberta, com o Docker Desktop aberto e com acesso ao banco.** Se o Mac estiver dormindo às 03:00, o macOS faz a cópia quando ele acordar. Se o Mac estiver desligado, a cópia daquele dia não acontece.
- **Se o Mac for perdido, as cópias se perdem junto.** Faça também uma segunda cópia num disco externo (seção "Segunda cópia").
- **Esta cópia leva só o banco.** As fotos e as exportações ficam no armazenamento (S3) e precisam da cópia própria do provedor (`docs/rollback.md`, seção 2). A `PHOTO_MASTER_KEY` fica num cofre separado das cópias.
- **A cifra não percebe alteração proposital no arquivo.** Guarde as cópias onde só você escreve. Antes de restaurar, o `restore.sh` confere se o arquivo abre e se o índice tem tabelas.

## Passo 1. Antes de instalar

1. Abra o Docker Desktop e marque "Start Docker Desktop when you sign in" (Settings, General). O `backup.sh` usa o `pg_dump` da imagem `postgres:18.7` dentro do Docker, porque o Mac não tem `pg_dump`.
2. O agendamento usa o caminho da cópia principal do repositório. Use a pasta que não muda de lugar, por exemplo `/Volumes/Dados/Projetos/Evo-Training/evo-training-api`.

## Passo 2. Guardar a senha e o endereço do banco no Chaveiro

Abra o Terminal e rode os comandos abaixo, um por vez. Cada comando pede o valor duas vezes. O que você digita não aparece na tela.

**Senha da cifra** (escolha uma senha longa, com 16 caracteres ou mais):
```
security add-generic-password -a "$USER" -s evo-training-backup -T /usr/bin/security -w
```
Guarde uma cópia desta senha fora do Mac, por exemplo num gerenciador de senhas ou num papel em lugar seguro. Sem ela, nenhuma cópia abre. Se o Mac for perdido, só essa cópia da senha abre as cópias do disco externo.

**Endereço do banco de produção**:
```
security add-generic-password -a "$USER" -s evo-training-backup-db -T /usr/bin/security -w
```
Cole o endereço no formato `postgresql://evo_backup:SENHA@HOST:5432/BANCO?sslmode=require`.
Use um papel de banco só para a cópia, que só lê. Num banco onde você é superusuário, crie o papel assim:
```
CREATE ROLE evo_backup LOGIN NOSUPERUSER BYPASSRLS PASSWORD '<senha nova>' IN ROLE pg_read_all_data;
```
O `BYPASSRLS` é necessário: sem ele, as regras de RLS escondem linhas e o `pg_dump` para com erro. Se o provedor do banco não deixar criar esse papel, use o endereço do `evo_migrator`, o mesmo de `docs/rollback.md`, seção 2.
Para um banco neste Mac, use `host.docker.internal` no lugar de `localhost`: o `pg_dump` roda dentro de um contêiner.

Para conferir se os itens existem (sem mostrar o valor):
```
security find-generic-password -s evo-training-backup > /dev/null && echo "senha da cifra: ok"
security find-generic-password -s evo-training-backup-db > /dev/null && echo "endereço do banco: ok"
```

## Passo 3. Instalar o agendamento das 03:00

Rode na pasta do repositório (`cd /Volumes/Dados/Projetos/Evo-Training/evo-training-api`):
```
sed -e "s#__REPO__#$PWD#g" -e "s#__HOME__#$HOME#g" scripts/backup/br.evotraining.backup.plist > ~/Library/LaunchAgents/br.evotraining.backup.plist
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/br.evotraining.backup.plist
```
Faça uma cópia agora, para testar:
```
launchctl kickstart gui/$(id -u)/br.evotraining.backup
tail -n 5 ~/Library/Logs/evo-training-backup.log
```
A última linha do registro precisa começar com a data e `ok:`.
Se o registro mostrar `Operation not permitted`, o macOS bloqueou o acesso ao disco `/Volumes/Dados`. Abra Ajustes do Sistema, Privacidade e Segurança, e libere o acesso para o `bash` (em "Acesso Total ao Disco" ou "Volumes Removíveis"). Depois rode o `kickstart` de novo.

Para desinstalar:
```
launchctl bootout gui/$(id -u)/br.evotraining.backup
rm ~/Library/LaunchAgents/br.evotraining.backup.plist
```

## Passo 4. Conferir as cópias

- `cat /Volumes/Dados/Backups/evo-training/ultima-copia-ok.txt` mostra a data da última cópia boa.
- `ls -l /Volumes/Dados/Backups/evo-training/` lista as cópias. Cada uma tem permissão `-rw-------`: só a sua conta lê.
- Quando uma cópia falha, o Mac mostra um aviso na tela ("A cópia do Evo-Training falhou"). O motivo fica em `~/Library/Logs/evo-training-backup.log`.
- Antes de gravar, o `backup.sh` confere se `/Volumes/Dados` tem 2 GB livres ou mais. Com menos, ele para e diz quanto espaço há.

## Como restaurar

Restaure sempre num banco novo e vazio. Não restaure por cima do banco em uso.
1. Siga `docs/rollback.md`, seção 10, passos 1 a 4: livro de apagamentos, papéis e banco novo com dono `evo_migrator`.
2. Rode, na pasta do repositório:
   ```
   scripts/backup/restore.sh /Volumes/Dados/Backups/evo-training/AAAA-MM-DD_HHMM.dump.enc
   ```
   O script pede o endereço do banco novo sem mostrá-lo na tela. Use um endereço do `evo_migrator` (ou de um papel que aja como ele). Você também pode passar o endereço na variável `RESTORE_DATABASE_URL`.
3. O script mostra o banco alvo (host, porta e nome, sem senha), confere a cópia e restaura numa transação só. Se der erro, nada fica pela metade.
4. Siga `docs/rollback.md`, seção 10, passos 6 a 10.

O `restore.sh` recusa o banco de produção. Ele trata como produção qualquer banco fora deste Mac e o mesmo banco de onde as cópias saem. Para restaurar mesmo assim, acrescente `--confirmo-restaurar` no fim do comando. Faça isso só com a aprovação do dono por escrito (`docs/rollback.md`, seção 8).
Durante a restauração, a cópia destrancada fica só na memória do contêiner (1 GB por padrão, `RESTORE_TMPFS_SIZE`). Ela nunca vai para o disco do Mac.

## Segunda cópia em disco externo

Uma vez por semana, ligue um disco externo e copie os arquivos:
```
mkdir -p "/Volumes/NOME_DO_DISCO/evo-training"
cp -p /Volumes/Dados/Backups/evo-training/*.dump.enc "/Volumes/NOME_DO_DISCO/evo-training/"
```
Os arquivos já saem cifrados. Guarde o disco longe do Mac. Não guarde a senha da cifra no mesmo disco.

## Ensaio registrado

Data: 2026-12-18. Feito neste Mac com o banco de desenvolvimento `evo_dev` no contêiner `evo-training-db` (PostgreSQL 18.7).
O ensaio usou um item de Chaveiro de teste (`evo-training-backup-ensaio`) com uma senha sorteada, um papel de leitura com `BYPASSRLS` para a cópia e um banco temporário `evo_restore_check_2ac906af` para a restauração.
No fim, o ensaio apagou o item do Chaveiro, os papéis de teste, o banco temporário e os arquivos de teste.
Saída real:
```
ok: /Volumes/Dados/Backups/evo-training/2026-12-18_1201.dump.enc (117872 bytes, 23 tabelas com dados)
permissão do arquivo: 600; da pasta: 700
cabeçalho: Salted__; contém PGDMP (dump em claro)? 0
banco alvo: host.docker.internal:55432/evo_restore_check_2ac906af
conferência: 23 tabelas com dados
restauração: ok em 13 s
origem: 23 tabelas, 352 linhas, políticas de RLS: 30
destino: 23 tabelas, 352 linhas, políticas de RLS: 30
diferenças: nenhuma
dono das tabelas no destino: evo_migrator
```
O ensaio também conferiu as recusas e a guarda das cópias:
```
alvo = banco de onde as cópias saem -> recusado (código 1)
host db.exemplo.com, fora do Mac -> recusado (código 1)
senha errada no Chaveiro -> "a cópia não abriu" (código 1)
BACKUP_MIN_FREE_GB=100000 -> "espaço livre insuficiente ... 9788 MB livres" (código 1)
endereço com localhost -> "use host.docker.internal" (código 1)
15 cópias antigas + 1 nova -> 14 ficaram; apagadas 2026-11-01 e 2026-11-02; outro-arquivo.txt ficou
```
Os 13 segundos valem para um banco pequeno (352 linhas). Um banco de produção maior demora mais: repita o ensaio quando o banco crescer.
O tempo da cópia (`backup.sh`) não foi medido sozinho: no ensaio, ele incluiu a espera na fila `heavy`, que estava ocupada por outros trabalhos.
