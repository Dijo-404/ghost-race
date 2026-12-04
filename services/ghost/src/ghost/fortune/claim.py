from dataclasses import asdict, dataclass
from datetime import UTC, datetime, timedelta
from decimal import ROUND_HALF_EVEN, Decimal
from math import exp, isfinite, sqrt
from statistics import NormalDist
from typing import Literal

from ghost.fortune import jokes

# model assumption: ETH daily log-return volatility, not a measured value
DAILY_VOL = 0.03
HORIZONS = (600, 86400)
P_EPS = 1e-4
CENT = Decimal("0.01")


@dataclass(frozen=True)
class Core:
    asset: str
    cmp: Literal["lt", "gt"]
    threshold: str
    deadline: str


def build_core(price: Decimal, p_up: float, horizon_seconds: int, now: datetime) -> Core:
    if horizon_seconds not in HORIZONS:
        raise ValueError(f"horizon must be one of {HORIZONS}")
    if not price.is_finite() or price <= 0:
        raise ValueError("price must be a positive finite number")
    if not isfinite(p_up):
        raise ValueError("p_up must be finite")
    if now.tzinfo is None:
        raise ValueError("now must be timezone-aware")

    p = min(max(p_up, P_EPS), 1 - P_EPS)
    z = NormalDist().inv_cdf(p)
    sigma = DAILY_VOL * sqrt(horizon_seconds / 86400)
    x = (price * Decimal(exp(-z * sigma))).quantize(CENT, rounding=ROUND_HALF_EVEN)
    deadline = now + timedelta(seconds=horizon_seconds)

    return Core(
        asset="ETH",
        cmp="gt" if p_up >= 0.5 else "lt",
        threshold=f"{x:f}",
        deadline=deadline.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
    )


def build_claim(
    price: Decimal,
    p_up: float,
    horizon_seconds: int,
    now: datetime,
    index: int = 0,
    use_llm: bool = False,
) -> dict:
    core = build_core(price, p_up, horizon_seconds, now)
    text = None
    if use_llm:
        try:
            text = jokes.llm_text(core)
            if core.threshold not in text:
                text = None
        except Exception:
            text = None
    if text is None:
        text = jokes.template_text(core, index)
    return {**asdict(core), "text": text}
