import time
from collections.abc import Callable
from dataclasses import dataclass
from decimal import Decimal
from functools import lru_cache
from typing import Annotated

import httpx
from fastapi import Depends

from ghost.config import Settings, get_settings

ATTEMPTS = 3
BACKOFF_SECONDS = 0.5
CACHE_SECONDS = 10.0


@dataclass(frozen=True)
class Sample:
    ts: str
    price: Decimal
    quote_id: str


class PricesUnavailable(Exception):
    pass


class PriceClient:
    def __init__(
        self,
        base_url: str,
        token: str,
        http: httpx.Client | None = None,
        clock: Callable[[], float] = time.monotonic,
        sleep: Callable[[float], None] = time.sleep,
    ) -> None:
        self._url = f"{base_url.rstrip('/')}/internal/prices"
        self._token = token
        self._http = http or httpx.Client(timeout=5.0)
        self._clock = clock
        self._sleep = sleep
        self._cache: dict[int, tuple[float, list[Sample]]] = {}

    def latest(self, minutes: int = 60) -> list[Sample]:
        now = self._clock()
        hit = self._cache.get(minutes)
        if hit and now - hit[0] < CACHE_SECONDS:
            return list(hit[1])
        samples = self._fetch(minutes)
        self._cache[minutes] = (now, samples)
        return list(samples)

    def _fetch(self, minutes: int) -> list[Sample]:
        for attempt in range(ATTEMPTS):
            if attempt:
                self._sleep(BACKOFF_SECONDS * 2 ** (attempt - 1))
            try:
                response = self._http.get(
                    self._url,
                    params={"minutes": minutes},
                    headers={"x-internal-token": self._token},
                )
            except httpx.TransportError:
                continue
            if response.status_code >= 500:
                continue
            if response.status_code != 200:
                raise PricesUnavailable(f"settlement answered {response.status_code}")
            return _parse(response)
        raise PricesUnavailable(f"settlement failed after {ATTEMPTS} attempts")


def _parse(response: httpx.Response) -> list[Sample]:
    try:
        rows = response.json()["samples"]
        samples = [_sample(row) for row in rows]
    except (ValueError, KeyError, TypeError, ArithmeticError) as exc:
        raise PricesUnavailable("settlement sent a malformed prices body") from exc
    return sorted(samples, key=lambda sample: sample.ts)


def _sample(row: dict) -> Sample:
    ts, price, quote_id = row["ts"], row["price"], row["quoteId"]
    if not (isinstance(ts, str) and isinstance(price, str) and isinstance(quote_id, str)):
        raise TypeError("sample fields must be strings")
    value = Decimal(price)
    if not value.is_finite() or value <= 0:
        raise ValueError("price must be finite and positive")
    return Sample(ts=ts, price=value, quote_id=quote_id)


class FakePriceClient:
    def __init__(self, samples: list[Sample]) -> None:
        self._samples = list(samples)

    def latest(self, minutes: int = 60) -> list[Sample]:
        return list(self._samples)


@lru_cache
def _client(base_url: str, token: str) -> PriceClient:
    return PriceClient(base_url, token)


def get_prices(settings: Annotated[Settings, Depends(get_settings)]) -> PriceClient:
    return _client(settings.settlement_url, settings.internal_token)
