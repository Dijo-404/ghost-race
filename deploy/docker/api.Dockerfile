# syntax=docker/dockerfile:1
# Build from the repo root: docker build -f deploy/docker/api.Dockerfile .

FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY apps/web/package.json apps/web/
COPY packages/protocol/package.json packages/protocol/
COPY packages/pay/package.json packages/pay/
COPY packages/store/package.json packages/store/
COPY scripts/package.json scripts/
COPY services/api/package.json services/api/
COPY services/settlement/package.json services/settlement/
RUN npm ci
COPY packages/protocol packages/protocol
COPY packages/store packages/store
COPY packages/pay packages/pay
COPY services/api services/api
RUN npm run build -w @ghost/protocol -w @ghost/store -w @ghost/pay && npm run build -w @ghost/api

FROM node:22-slim
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/web/package.json apps/web/
COPY packages/protocol/package.json packages/protocol/
COPY packages/pay/package.json packages/pay/
COPY packages/store/package.json packages/store/
COPY scripts/package.json scripts/
COPY services/api/package.json services/api/
COPY services/settlement/package.json services/settlement/
RUN npm ci --omit=dev --workspace @ghost/api --workspace @ghost/pay --workspace @ghost/protocol --workspace @ghost/store && npm cache clean --force
COPY --from=build /app/packages/protocol/dist packages/protocol/dist
COPY --from=build /app/packages/pay/dist packages/pay/dist
COPY --from=build /app/packages/store/dist packages/store/dist
COPY --from=build /app/packages/store/schema.sql packages/store/schema.sql
COPY --from=build /app/services/api/dist services/api/dist
USER node
EXPOSE 8003
CMD ["node", "services/api/dist/index.js"]
