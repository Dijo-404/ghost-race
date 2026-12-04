import math

P_UP_LONG = 0.55
P_UP_SHORT = 0.45
MAX_SLIP_BPS_CAP = 100


def build_plan(p_up: float, max_swap_usd: float, max_slip_bps: int = 50) -> dict:
    if not 0 <= p_up <= 1:
        raise ValueError("pUp must be in [0, 1]")
    if not (math.isfinite(max_swap_usd) and max_swap_usd >= 0):
        raise ValueError("max_swap_usd must be finite and >= 0")
    p = round(p_up, 4)
    if p >= P_UP_LONG:
        direction = "UP"
    elif p <= P_UP_SHORT:
        direction = "DOWN"
    else:
        direction = "FLAT"
    size = 0.0 if direction == "FLAT" else round(max_swap_usd * abs(p - 0.5) * 2, 2)
    slip = max(0, min(int(max_slip_bps), MAX_SLIP_BPS_CAP))
    return {"dir": direction, "pUp": p, "sizeUsd": size, "maxSlipBps": slip}
