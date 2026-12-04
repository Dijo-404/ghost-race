from typing import Annotated

from fastapi import APIRouter, Depends

from ghost.config import Settings, get_settings

PUBLIC = True
VERSION = "0.1.0"

router = APIRouter()


@router.get("/health")
def health(settings: Annotated[Settings, Depends(get_settings)]) -> dict[str, object]:
    return {"ok": True, "paused": settings.ghost_paused, "version": VERSION}
