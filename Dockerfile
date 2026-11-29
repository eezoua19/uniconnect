# UniConnect — image de production (API + temps réel + interface compilée sur un seul port)
# ⚠ Non testé sur la machine de développement (Docker Desktop n'était pas démarré) : à valider avant usage.

FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci
COPY . .
RUN npm run build

FROM node:24-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci --omit=dev -w server --include-workspace-root \
 && mkdir -p server/data server/storage server/backups && chown -R node:node /app
COPY --chown=node:node server/src server/src
COPY --chown=node:node server/migrations server/migrations
COPY --chown=node:node --from=build /app/web/dist web/dist
USER node
EXPOSE 4000
VOLUME ["/app/server/data", "/app/server/storage", "/app/server/backups"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s CMD node -e "fetch('http://localhost:4000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server/src/index.ts"]
