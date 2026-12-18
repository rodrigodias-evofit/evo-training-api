# Imagem da API. O build da imagem não faz parte da porta de saída (HIST-ET-001).
FROM node:24.24.0-slim AS build
WORKDIR /app
RUN corepack enable
COPY package.json yarn.lock .yarnrc.yml ./
RUN yarn install --immutable
COPY prisma ./prisma
COPY prisma.config.ts tsconfig.json tsconfig.build.json nest-cli.json ./
RUN yarn prisma generate
COPY src ./src
RUN yarn build

FROM node:24.24.0-slim AS deps
WORKDIR /app
RUN corepack enable
COPY package.json yarn.lock .yarnrc.yml ./
RUN yarn workspaces focus --production

FROM node:24.24.0-slim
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
# A migração roda fora da API, com o papel evo_migrator: `prisma migrate deploy`.
CMD ["node", "dist/main.js"]
