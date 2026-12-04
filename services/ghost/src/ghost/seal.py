import hashlib
import math
import re
import secrets
from collections.abc import Mapping

import rfc8785

__all__ = ["canonicalize", "generate_salt", "commitment_of"]

_SALT_RE = r"[0-9a-f]{64}"
_MAX_MAGNITUDE = 1e15


def _check_numbers(value: object) -> None:
    if isinstance(value, Mapping):
        for item in value.values():
            _check_numbers(item)
    elif isinstance(value, (list, tuple)):
        for item in value:
            _check_numbers(item)
    elif isinstance(value, float):
        if not math.isfinite(value):
            raise ValueError("plan numbers must be finite")
        if abs(value) >= _MAX_MAGNITUDE:
            raise ValueError("plan numbers must have magnitude below 1e15")
        text = repr(value)
        if "e" in text or len(text.partition(".")[2]) > 4:
            raise ValueError("plan decimals must have at most 4 places and no exponent")
    elif isinstance(value, int) and abs(value) >= _MAX_MAGNITUDE:
        raise ValueError("plan integers must have magnitude below 1e15")


def canonicalize(plan: dict) -> str:
    _check_numbers(plan)
    return rfc8785.dumps(plan).decode("utf-8")


def generate_salt() -> str:
    return secrets.token_bytes(32).hex()


def commitment_of(plan: dict, salt: str) -> str:
    if not re.fullmatch(_SALT_RE, salt):
        raise ValueError("salt must be 64 lowercase hex characters")
    payload = canonicalize(plan).encode("utf-8") + b"|" + salt.encode("utf-8")
    return hashlib.sha256(payload).hexdigest()
