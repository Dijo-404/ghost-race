# syntax=docker/dockerfile:1
# One container for a single free web service: api (public port), settlement and ghost (loopback only).
# Build from the repo root: docker build -f deploy/docker/all.Dockerfile .

FROM node:22-slim AS nodebuild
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
COPY services/settlement services/settlement
RUN npm run build -w @ghost/protocol -w @ghost/store -w @ghost/pay && npm run build -w @ghost/api -w @ghost/settlement
RUN rm -rf node_modules && npm ci --omit=dev --workspace @ghost/api --workspace @ghost/settlement --workspace @ghost/pay --workspace @ghost/protocol --workspace @ghost/store && npm cache clean --force

FROM python:3.12-slim AS pybuild
COPY --from=ghcr.io/astral-sh/uv:0.13.7 /uv /bin/uv
ENV UV_LINK_MODE=copy UV_COMPILE_BYTECODE=1 UV_PYTHON_DOWNLOADS=never
WORKDIR /app/services/ghost
COPY services/ghost/pyproject.toml services/ghost/uv.lock services/ghost/.python-version ./
RUN uv sync --locked --no-dev --no-install-project
COPY services/ghost/README.md ./
COPY services/ghost/src ./src
RUN uv sync --locked --no-dev

FROM python:3.12-slim
ENV NODE_ENV=production UV_PYTHON_DOWNLOADS=never UV_NO_CACHE=1 PYTHONUNBUFFERED=1
COPY --from=node:22-slim /usr/local/bin/node /usr/local/bin/node
COPY --from=ghcr.io/astral-sh/uv:0.13.7 /uv /bin/uv
WORKDIR /app
COPY package.json package-lock.json ./
COPY --from=nodebuild /app/node_modules node_modules
COPY --from=nodebuild /app/packages packages
COPY --from=nodebuild /app/services/api/package.json services/api/package.json
COPY --from=nodebuild /app/services/api/dist services/api/dist
COPY --from=nodebuild /app/services/settlement/package.json services/settlement/package.json
COPY --from=nodebuild /app/services/settlement/dist services/settlement/dist
COPY --from=pybuild /app/services/ghost services/ghost
COPY deploy/docker/all-start.sh /app/start.sh
RUN useradd --no-create-home --uid 10001 app && chmod +x /app/start.sh
USER app
EXPOSE 10000
CMD ["/app/start.sh"]
