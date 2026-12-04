from dataclasses import dataclass
from functools import lru_cache
from typing import Annotated, Any

import httpx
from fastapi import Depends

from ghost.config import Settings, get_settings

TIMEOUT_SECONDS = 60.0


@dataclass(frozen=True)
class SwapResult:
    swap_tx: str | None
    error: str | None
    vetoed: bool


UNREACHABLE = SwapResult(None, "settlement_unreachable", False)
UNKNOWN = SwapResult(None, "swap_outcome_unknown", False)


class SwapClient:
    def __init__(self, base_url: str, token: str, http: httpx.Client | None = None) -> None:
        self._url = f"{base_url.rstrip('/')}/internal/swap"
        self._token = token
        self._http = http or httpx.Client(timeout=TIMEOUT_SECONDS)

    def execute(
        self, round_id: str, direction: str, size_usd: float, max_slip_bps: int
    ) -> SwapResult:
        body = {
            "roundId": round_id,
            "dir": direction,
            "sizeUsd": size_usd,
            "maxSlipBps": max_slip_bps,
        }
        try:
            response = self._http.post(
                self._url, json=body, headers={"x-internal-token": self._token}
            )
        except httpx.TransportError:
            return UNREACHABLE
        return _parse(response)


def _parse(response: httpx.Response) -> SwapResult:
    # Settlement answered but the outcome is unclear, so the swap may have run.
    if response.status_code != 200:
        return UNKNOWN
    try:
        data: Any = response.json()
        swap_tx, error, vetoed = data["swapTx"], data["error"], data["vetoed"]
    except (ValueError, KeyError, TypeError):
        return UNKNOWN
    if not (swap_tx is None or isinstance(swap_tx, str)):
        return UNKNOWN
    if not (error is None or isinstance(error, str)) or not isinstance(vetoed, bool):
        return UNKNOWN
    return SwapResult(swap_tx, error, vetoed)


@lru_cache
def _client(base_url: str, token: str) -> SwapClient:
    return SwapClient(base_url, token)


def get_swap_client(settings: Annotated[Settings, Depends(get_settings)]) -> SwapClient:
    return _client(settings.settlement_url, settings.internal_token)
