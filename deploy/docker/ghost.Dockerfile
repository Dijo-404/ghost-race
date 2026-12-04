# syntax=docker/dockerfile:1
# Build from the repo root: docker build -f deploy/docker/ghost.Dockerfile .

FROM python:3.12-slim AS build
COPY --from=ghcr.io/astral-sh/uv:0.13.7 /uv /bin/uv
ENV UV_LINK_MODE=copy UV_COMPILE_BYTECODE=1 UV_PYTHON_DOWNLOADS=never
WORKDIR /app/services/ghost
COPY services/ghost/pyproject.toml services/ghost/uv.lock services/ghost/.python-version ./
RUN uv sync --locked --no-dev --no-install-project
COPY services/ghost/README.md ./
COPY services/ghost/src ./src
RUN uv sync --locked --no-dev

FROM python:3.12-slim
COPY --from=ghcr.io/astral-sh/uv:0.13.7 /uv /bin/uv
ENV UV_PYTHON_DOWNLOADS=never UV_NO_CACHE=1 PYTHONUNBUFFERED=1
WORKDIR /app/services/ghost
COPY --from=build /app/services/ghost /app/services/ghost
RUN useradd --no-create-home --uid 10001 ghost
USER ghost
EXPOSE 8001
CMD ["uv", "run", "--no-sync", "uvicorn", "ghost.app:create_app", "--factory", "--host", "0.0.0.0", "--port", "8001"]
