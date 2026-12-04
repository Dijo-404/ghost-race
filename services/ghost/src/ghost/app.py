import importlib
import pkgutil

from fastapi import APIRouter, Depends, FastAPI

import ghost.routes as routes
from ghost.auth import require_internal_token
from ghost.errors import register_error_handlers


def create_app() -> FastAPI:
    app = FastAPI(title="ghost")
    register_error_handlers(app)
    for info in pkgutil.iter_modules(routes.__path__):
        module = importlib.import_module(f"{routes.__name__}.{info.name}")
        router = getattr(module, "router", None)
        if not isinstance(router, APIRouter):
            continue
        public = getattr(module, "PUBLIC", False)
        app.include_router(router, dependencies=[] if public else [Depends(require_internal_token)])
    return app
