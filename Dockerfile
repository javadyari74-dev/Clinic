# Online multi-clinic server: the API and the web app in one image.
# Build:  docker build -t clinic-online .
# Run:    see deploy/README.md (docker compose with HTTPS)

# npm registry (a mirror where registry.npmjs.org is not reachable)
ARG NPM_REGISTRY=https://registry.npmjs.org/

FROM node:22-bookworm-slim AS build
ARG NPM_REGISTRY
ENV npm_config_registry=${NPM_REGISTRY}
WORKDIR /src
RUN npm install -g pnpm@10.28.0 --no-audit --no-fund
COPY . .
RUN pnpm install --frozen-lockfile
RUN BASE_PATH=/ PORT=5173 NODE_ENV=production pnpm --filter @workspace/beauty-clinic run build \
 && BASE_PATH=/ PORT=5173 NODE_ENV=production pnpm --filter @workspace/beauty-clinic run build:ssr \
 && pnpm --filter @workspace/api-server run build

FROM node:22-bookworm-slim
ARG NPM_REGISTRY
WORKDIR /app
ENV NODE_ENV=production
# The only package the server bundle loads from node_modules (native SQLite driver)
RUN npm init -y >/dev/null \
 && npm install --omit=dev --no-audit --no-fund --registry="${NPM_REGISTRY}" @libsql/client@0.15.15 \
 && npm cache clean --force
COPY --from=build /src/artifacts/api-server/dist ./dist
COPY --from=build /src/artifacts/beauty-clinic/dist/public ./public
# Server-side render of the public pages (search engines read their text); found as ../ssr from ./public
COPY --from=build /src/artifacts/beauty-clinic/dist/ssr ./ssr
RUN mkdir -p /data && chown node:node /data
ENV PORT=8080 \
    MULTI_TENANT=1 \
    PLATFORM_DATA_DIR=/data \
    SERVE_STATIC_DIR=/app/public \
    TRUST_PROXY=1
VOLUME /data
EXPOSE 8080
USER node
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "--enable-source-maps", "dist/index.mjs"]
