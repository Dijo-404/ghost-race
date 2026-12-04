import secrets
from typing import Annotated

from fastapi import Depends, Header

from ghost.config import Settings, get_settings
from ghost.errors import ApiError


def require_internal_token(
    settings: Annotated[Settings, Depends(get_settings)],
    x_internal_token: Annotated[str | None, Header()] = None,
) -> None:
    # An unset INTERNAL_TOKEN must reject everything, including an empty header.
    expected = settings.internal_token.encode()
    given = (x_internal_token or "").encode()
    if not expected or not secrets.compare_digest(given, expected):
        raise ApiError(401, "unauthorized", "missing or invalid x-internal-token")
