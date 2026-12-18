# Imagem da API. O build da imagem não faz parte da porta de saída (HIST-ET-001).
# A imagem base fica presa pelo digest. A tag fica para leitura; o Dependabot (docker) propõe a troca dos dois juntos.
FROM node:24.24.0-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8 AS build
WORKDIR /app
RUN corepack enable
COPY package.json yarn.lock .yarnrc.yml ./
RUN yarn install --immutable
COPY prisma ./prisma
COPY prisma.config.ts tsconfig.json tsconfig.build.json nest-cli.json ./
RUN yarn prisma generate
COPY src ./src
RUN yarn build

FROM node:24.24.0-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8 AS deps
WORKDIR /app
RUN corepack enable
COPY package.json yarn.lock .yarnrc.yml ./
RUN yarn workspaces focus --production

FROM node:24.24.0-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8
ENV NODE_ENV=production
WORKDIR /app
RUN useradd --system --uid 10001 evo
COPY --from=deps /app/package.json ./
COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
# HIST-ET-027: a rota 103 lê o aviso na inicialização; sem o arquivo a API não sobe.
COPY docs/privacidade-aviso.md ./docs/privacidade-aviso.md
USER evo
EXPOSE 4310
# A imagem slim não tem curl: o teste de vida usa o fetch do Node. /healthz não toca o banco (o /readyz toca).
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 4310) + '/healthz').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
# A migração roda fora da API, com o papel evo_migrator: `prisma migrate deploy`.
CMD ["node", "dist/main.js"]
