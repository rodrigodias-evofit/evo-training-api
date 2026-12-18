#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
free_gb=$(df -g /System/Volumes/Data | awk 'NR==2{print $4}')
[ "$free_gb" -ge 10 ] || { echo "Menos de 10 GB livres em /System/Volumes/Data: pare."; exit 1; }
mkdir -p .dev /Volumes/Dados/Docker/evo-training/pg
if [ ! -f .dev/secrets.env ]; then
  umask 077
  { echo "EVO_PG_SUPERUSER_PASSWORD=$(openssl rand -hex 16)"
    echo "EVO_MIGRATOR_PASSWORD=$(openssl rand -hex 16)"
    echo "EVO_APP_PASSWORD=$(openssl rand -hex 16)"
    echo "EVO_OPS_PASSWORD=$(openssl rand -hex 16)"; } > .dev/secrets.env
fi
# acrescenta o que faltar, sem apagar valores que já existem
for k in AUTH_HMAC_KEY WEB_SHARED_SECRET; do
  grep -q "^$k=" .dev/secrets.env || { umask 077; echo "$k=$(openssl rand -hex 32)" >> .dev/secrets.env; }
done
# HIST-ET-023: chave mestra das fotos (base64 de 32 bytes) e segredo do link assinado
grep -q "^PHOTO_MASTER_KEY=" .dev/secrets.env || { umask 077; echo "PHOTO_MASTER_KEY=$(openssl rand -base64 32)" >> .dev/secrets.env; }
grep -q "^PHOTO_LINK_SECRET=" .dev/secrets.env || { umask 077; echo "PHOTO_LINK_SECRET=$(openssl rand -hex 32)" >> .dev/secrets.env; }
set -a; . .dev/secrets.env; set +a
heavy docker compose -f compose.dev.yaml up -d db
until docker compose -f compose.dev.yaml exec -T db pg_isready -U postgres -d evo_dev >/dev/null 2>&1; do sleep 1; done
docker compose -f compose.dev.yaml exec -T db psql -U postgres -d evo_dev -v ON_ERROR_STOP=1 \
  -v migrator_pw="$EVO_MIGRATOR_PASSWORD" -v app_pw="$EVO_APP_PASSWORD" -v ops_pw="$EVO_OPS_PASSWORD" \
  -f - < docker/initdb/00-roles.sql
export MIGRATION_DATABASE_URL="postgresql://evo_migrator:${EVO_MIGRATOR_PASSWORD}@127.0.0.1:55432/evo_dev"
export DATABASE_URL="postgresql://app:${EVO_APP_PASSWORD}@127.0.0.1:55432/evo_dev"
export OPS_DATABASE_URL="postgresql://evo_ops:${EVO_OPS_PASSWORD}@127.0.0.1:55432/evo_dev"   # só src/cli
heavy yarn prisma migrate deploy
echo "Banco pronto. Inicie a API com: heavy yarn build && node dist/main.js (ou yarn dev)."
# catálogo base de exercícios (idempotente): precisa da API compilada (dist/)
if [ -f dist/cli/main.js ]; then
  OPS_DATABASE_URL="$OPS_DATABASE_URL" DATABASE_URL="$DATABASE_URL" node dist/cli/main.js catalog:import prisma/seed/catalog.v1.json
else
  echo "Para importar o catálogo base: heavy yarn build && node dist/cli/main.js catalog:import prisma/seed/catalog.v1.json"
fi
