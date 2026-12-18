#!/usr/bin/env bash
# Cópia de segurança diária do banco, cifrada, gravada neste Mac. Guia: docs/backup.md.
#
# Uso: scripts/backup/backup.sh   (sem argumentos; nenhuma senha entra pela linha de comando)
#
# De onde vêm os segredos:
#   - senha da cifra: item do Chaveiro do macOS com o serviço $BACKUP_KEYCHAIN_SERVICE (padrão evo-training-backup);
#   - endereço do banco: variável BACKUP_DATABASE_URL ou, sem ela, item do Chaveiro $BACKUP_KEYCHAIN_DB_SERVICE
#     (padrão evo-training-backup-db).
# Outras variáveis (opcionais):
#   BACKUP_DIR           pasta das cópias (padrão /Volumes/Dados/Backups/evo-training)
#   BACKUP_KEEP          quantas cópias guardar (padrão 14)
#   BACKUP_MIN_FREE_GB   espaço livre mínimo na pasta das cópias, em GB (padrão 2)
#   BACKUP_PG_IMAGE      imagem com o pg_dump (padrão: a mesma postgres 18.7 do CI, presa pelo digest)
#   BACKUP_NOTIFY        1 mostra um aviso na tela do Mac quando a cópia falha; 0 desliga (padrão 1)
set -euo pipefail
umask 077

DIR="${BACKUP_DIR:-/Volumes/Dados/Backups/evo-training}"
KEEP="${BACKUP_KEEP:-14}"
MIN_FREE_GB="${BACKUP_MIN_FREE_GB:-2}"
IMAGE="${BACKUP_PG_IMAGE:-postgres:18.7@sha256:768da55bc59463b98ff61568830df30af8bd092a37cd58b96de65ce3ceb8b2a1}"
KC_PASS="${BACKUP_KEYCHAIN_SERVICE:-evo-training-backup}"
KC_DB="${BACKUP_KEYCHAIN_DB_SERVICE:-evo-training-backup-db}"
NOTIFY="${BACKUP_NOTIFY:-1}"
OPENSSL=(openssl enc -aes-256-cbc -pbkdf2 -iter 600000)

log() { printf '%s %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*"; }
partial=""
lock=""
fail() {
  log "ERRO: $*" >&2
  if [ "$NOTIFY" = "1" ] && command -v osascript >/dev/null 2>&1; then
    osascript -e 'display notification "Veja ~/Library/Logs/evo-training-backup.log" with title "A cópia do Evo-Training falhou"' >/dev/null 2>&1 || true
  fi
  exit 1
}
cleanup() {
  [ -n "$partial" ] && rm -f "$partial"
  [ -n "$lock" ] && rmdir "$lock" 2>/dev/null
  return 0
}
trap cleanup EXIT
trap 'fail "a cópia parou na linha $LINENO"' ERR

# A fila heavy deixa um comando pesado por vez neste Mac. Sem ela (outra máquina), o docker roda direto.
if command -v heavy >/dev/null 2>&1; then HEAVY=(heavy); else HEAVY=(); fi

[[ "$KEEP" =~ ^[1-9][0-9]*$ ]] || fail "BACKUP_KEEP precisa ser um número inteiro maior que zero"
[[ "$MIN_FREE_GB" =~ ^[0-9]+$ ]] || fail "BACKUP_MIN_FREE_GB precisa ser um número inteiro"

# 1. Espaço livre. A pasta pode não existir ainda: o df olha a pasta-mãe que já existe.
probe="$DIR"
while [ ! -d "$probe" ]; do probe="$(dirname "$probe")"; done
free_kb="$(df -Pk "$probe" | awk 'NR==2 {print $4}')"
need_kb=$((MIN_FREE_GB * 1024 * 1024))
if [ "$free_kb" -lt "$need_kb" ]; then
  fail "espaço livre insuficiente em $probe: $((free_kb / 1024)) MB livres, o mínimo é ${MIN_FREE_GB} GB. Libere espaço e rode de novo."
fi

mkdir -p "$DIR"
chmod 700 "$DIR"
lock="$DIR/.backup.lock"
mkdir "$lock" 2>/dev/null || { lock=""; fail "outra cópia já está rodando (trava $DIR/.backup.lock). Se nenhuma estiver rodando, apague a trava."; }

# 2. Segredos. A senha da cifra nunca vai para argumento, arquivo ou registro.
docker info >/dev/null 2>&1 || fail "o Docker não está ligado. Abra o Docker Desktop e rode de novo."
pass="$(security find-generic-password -s "$KC_PASS" -w 2>/dev/null)" || fail "o Chaveiro não tem o item '$KC_PASS' (senha da cifra). Veja docs/backup.md, passo 2."
[ "${#pass}" -ge 16 ] || fail "a senha da cifra no Chaveiro tem menos de 16 caracteres"
url="${BACKUP_DATABASE_URL:-}"
if [ -z "$url" ]; then
  url="$(security find-generic-password -s "$KC_DB" -w 2>/dev/null)" || fail "falta o endereço do banco: defina BACKUP_DATABASE_URL ou crie o item '$KC_DB' no Chaveiro (docs/backup.md, passo 2)."
fi
rest="${url#*://}"; rest="${rest##*@}"; hostport="${rest%%/*}"; db="${rest#*/}"; db="${db%%\?*}"
case "${hostport%:*}" in
  localhost|127.0.0.1|"[::1]") fail "o pg_dump roda dentro de um contêiner, onde localhost é o próprio contêiner. Para um banco neste Mac, use host.docker.internal no endereço." ;;
esac

stamp="$(date '+%Y-%m-%d_%H%M')"
final="$DIR/$stamp.dump.enc"
[ -e "$final" ] && fail "já existe uma cópia com o nome $stamp.dump.enc. Espere um minuto e rode de novo."
partial="$DIR/.$stamp.dump.enc.parcial"

# 3. Dump e cifra. O endereço entra no contêiner pela entrada padrão: não fica no `docker inspect` nem no `ps` do Mac.
log "início: banco $db"
start=$SECONDS
printf '%s\n' "$url" \
  | ${HEAVY[@]+"${HEAVY[@]}"} docker run -i --rm "$IMAGE" sh -c 'IFS= read -r u; exec pg_dump --format=custom --no-password --dbname="$u"' \
  | "${OPENSSL[@]}" -salt -out "$partial" -pass fd:3 3< <(printf '%s' "$pass")
[ -s "$partial" ] || fail "o arquivo cifrado saiu vazio"

# 4. Conferência: decifra e lê o índice da cópia num contêiner sem rede. Arquivo que não abre não é cópia.
entries="$("${OPENSSL[@]}" -d -in "$partial" -pass fd:3 3< <(printf '%s' "$pass") \
  | ${HEAVY[@]+"${HEAVY[@]}"} docker run -i --rm --network none "$IMAGE" pg_restore --list | grep -c ' TABLE DATA ' || true)"
[ "$entries" -ge 1 ] || fail "a conferência da cópia falhou: o índice não tem nenhuma tabela com dados"

chmod 600 "$partial"
mv "$partial" "$final"
partial=""
size="$(stat -f %z "$final")"
log "ok: $final ($size bytes, $entries tabelas com dados, $((SECONDS - start)) s)"

# 5. Guarda: mantém as $KEEP cópias mais novas. Só apaga arquivos com o nome AAAA-MM-DD_HHMM.dump.enc.
copies=()
while IFS= read -r f; do copies+=("$f"); done < <(
  find "$DIR" -maxdepth 1 -type f -name '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]_[0-9][0-9][0-9][0-9].dump.enc' | sort -r
)
if [ "${#copies[@]}" -gt "$KEEP" ]; then
  for f in "${copies[@]:$KEEP}"; do
    rm -f "$f"
    log "apagada (mais antiga que as $KEEP últimas): $(basename "$f")"
  done
fi
date '+%Y-%m-%d %H:%M:%S' > "$DIR/ultima-copia-ok.txt"
