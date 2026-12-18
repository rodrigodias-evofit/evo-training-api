#!/usr/bin/env bash
# Decifra uma cópia feita pelo backup.sh e restaura num banco alvo. Guia: docs/backup.md.
#
# Uso: scripts/backup/restore.sh <arquivo .dump.enc> [--confirmo-restaurar]
#
# O banco alvo vem de RESTORE_DATABASE_URL. Sem a variável, o script pede o endereço no terminal, sem mostrá-lo.
# O banco alvo precisa existir e estar vazio (docs/rollback.md, seção 10). A restauração roda numa transação só:
# se der erro, nada fica pela metade.
# O script recusa o banco de produção sem --confirmo-restaurar. Ele trata como produção:
#   - qualquer host fora deste Mac (fora de host.docker.internal, localhost, 127.0.0.1 e [::1]);
#   - o mesmo host, porta e banco de onde as cópias saem (BACKUP_DATABASE_URL ou o item do Chaveiro).
# Outras variáveis (opcionais): BACKUP_KEYCHAIN_SERVICE, BACKUP_KEYCHAIN_DB_SERVICE e BACKUP_PG_IMAGE (as mesmas do
# backup.sh) e RESTORE_TMPFS_SIZE (memória para a cópia decifrada dentro do contêiner; padrão 1g).
set -euo pipefail
umask 077

IMAGE="${BACKUP_PG_IMAGE:-postgres:18.7@sha256:768da55bc59463b98ff61568830df30af8bd092a37cd58b96de65ce3ceb8b2a1}"
KC_PASS="${BACKUP_KEYCHAIN_SERVICE:-evo-training-backup}"
KC_DB="${BACKUP_KEYCHAIN_DB_SERVICE:-evo-training-backup-db}"
TMPFS_SIZE="${RESTORE_TMPFS_SIZE:-1g}"
OPENSSL=(openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000)

fail() { echo "ERRO: $*" >&2; exit 1; }
if command -v heavy >/dev/null 2>&1; then HEAVY=(heavy); else HEAVY=(); fi

file="${1:-}"
confirm="${2:-}"
[ -n "$file" ] || fail "uso: restore.sh <arquivo .dump.enc> [--confirmo-restaurar]"
[ -f "$file" ] || fail "arquivo não encontrado: $file"
[ -z "$confirm" ] || [ "$confirm" = "--confirmo-restaurar" ] || fail "opção desconhecida: $confirm"

# host:porta/banco de um endereço postgresql://, sem usuário nem senha.
target_of() {
  local rest hostport host port db
  rest="${1#*://}"; rest="${rest##*@}"; hostport="${rest%%/*}"; db="${rest#*/}"; db="${db%%\?*}"
  if [[ "$hostport" == *:* && "${hostport##*:}" =~ ^[0-9]+$ ]]; then host="${hostport%:*}"; port="${hostport##*:}"; else host="$hostport"; port=5432; fi
  printf '%s:%s/%s' "$host" "$port" "$db"
}

url="${RESTORE_DATABASE_URL:-}"
if [ -z "$url" ]; then
  read -rsp "Cole o endereço do banco alvo (ele não aparece na tela) e tecle Enter: " url; echo
fi
[[ "$url" == postgres://* || "$url" == postgresql://* ]] || fail "o endereço do banco alvo precisa começar com postgresql://"
target="$(target_of "$url")"
host="${target%%:*}"; [[ "$target" == "["* ]] && host="${target%%]*}]"
echo "banco alvo: $target"

case "$host" in
  localhost|127.0.0.1|"[::1]") fail "o pg_restore roda dentro de um contêiner, onde localhost é o próprio contêiner. Para um banco neste Mac, use host.docker.internal no endereço." ;;
esac

# Produção: host fora deste Mac, ou o mesmo banco de onde as cópias saem.
why=""
[ "$host" = "host.docker.internal" ] || why="o host não é deste Mac"
source_url="${BACKUP_DATABASE_URL:-$(security find-generic-password -s "$KC_DB" -w 2>/dev/null || true)}"
if [ -n "$source_url" ] && [ "$(target_of "$source_url")" = "$target" ]; then why="é o mesmo banco de onde as cópias saem"; fi
source_url=""
if [ -n "$why" ] && [ "$confirm" != "--confirmo-restaurar" ]; then
  fail "recusado: o alvo parece ser o banco de produção ($why). Restaure num banco novo. Para restaurar mesmo assim, repita o comando com --confirmo-restaurar."
fi

pass="$(security find-generic-password -s "$KC_PASS" -w 2>/dev/null)" || fail "o Chaveiro não tem o item '$KC_PASS' (senha da cifra)."
decrypt() { "${OPENSSL[@]}" -in "$file" -pass fd:3 3< <(printf '%s' "$pass"); }
start=$SECONDS

# 1. Conferência: a cópia abre com a senha e o índice tem tabelas com dados. O contêiner roda sem rede.
list="$(decrypt | ${HEAVY[@]+"${HEAVY[@]}"} docker run -i --rm --network none "$IMAGE" pg_restore --list)" \
  || fail "a cópia não abriu: senha errada no Chaveiro ou arquivo danificado"
entries="$(printf '%s\n' "$list" | grep -c ' TABLE DATA ' || true)"
[ "$entries" -ge 1 ] || fail "a cópia não tem nenhuma tabela com dados"
echo "conferência: $entries tabelas com dados"

# 2. Restauração. A cópia decifrada fica só na memória do contêiner (tmpfs), nunca no disco do Mac.
#    O endereço entra pela primeira linha da entrada padrão; o resto da entrada é a cópia.
{ printf '%s\n' "$url"; decrypt; } \
  | ${HEAVY[@]+"${HEAVY[@]}"} docker run -i --rm --tmpfs "/trabalho:rw,size=$TMPFS_SIZE,mode=1777" "$IMAGE" sh -c \
    'IFS= read -r u; cat > /trabalho/copia.dump && exec pg_restore --exit-on-error --single-transaction --no-password --dbname="$u" /trabalho/copia.dump' \
  || fail "a restauração falhou e foi desfeita por inteiro (transação única). O banco alvo ficou como estava."
echo "restauração: ok em $((SECONDS - start)) s"
