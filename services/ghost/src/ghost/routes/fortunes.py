import json
import re
import threading
from collections.abc import Callable
from datetime import datetime, timedelta
from typing import Annotated, Any

from fastapi import APIRouter, Depends
from pydantic import BaseModel

from ghost.brain.momentum import MomentumModel
from ghost.config import Settings, get_settings
from ghost.errors import ApiError
from ghost.hcs import HcsPublisher, Published, get_publisher
from ghost.prices import PriceClient, PricesUnavailable, Sample, get_prices
from ghost.routes.rounds import get_model, get_now
from ghost.seal import canonicalize, commitment_of, generate_salt
from ghost.vault import SecretRecord, Vault, get_vault

router = APIRouter()

STAMP = "%Y-%m-%dT%H:%M:%SZ"
HORIZONS = {86400, 600}
FORTUNE_ID = r"f-[0-9a-f]{8}"
_locks: dict[str, threading.Lock] = {}
_locks_guard = threading.Lock()


class SealBody(BaseModel):
    id: str
    buyer: str
    paymentTx: str
    horizonSeconds: int


def get_claim_builder() -> Callable[..., dict]:
    # shortcut: imported lazily until ghost.fortune.claim (#15) lands, so the app still starts
    from ghost.fortune.claim import build_claim

    return build_claim


def _invalid() -> ApiError:
    return ApiError(422, "invalid_request", "request failed validation")


def _check(body: SealBody) -> None:
    if not re.fullmatch(FORTUNE_ID, body.id) or body.horizonSeconds not in HORIZONS:
        raise _invalid()


def _lock(fortune_id: str) -> threading.Lock:
    # shortcut: in-process lock, one ghost instance; use a vault row lock before scaling out
    with _locks_guard:
        return _locks.setdefault(fortune_id, threading.Lock())


def _publish(publisher: HcsPublisher, topic: str, body: dict[str, Any]) -> Published:
    try:
        return publisher.publish(topic, body)
    except Exception as exc:
        raise ApiError(
            503, "UPSTREAM_UNAVAILABLE", "could not publish to the commit topic"
        ) from exc


def _samples(prices: PriceClient) -> list[Sample]:
    try:
        return prices.latest(60)
    except PricesUnavailable as exc:
        raise ApiError(503, "UPSTREAM_UNAVAILABLE", "prices unavailable") from exc


def _new_row(
    fortune_id: str,
    horizon: int,
    vault: Vault,
    prices: PriceClient,
    model: MomentumModel,
    build_claim: Callable[..., dict],
    now: datetime,
) -> SecretRecord:
    samples = _samples(prices)
    try:
        p_up = model.predict_p_up(samples)
    except ValueError as exc:
        raise ApiError(503, "UPSTREAM_UNAVAILABLE", "prices unavailable") from exc
    try:
        claim = build_claim(samples[-1].price, p_up, horizon, now)
    except ValueError as exc:
        raise ApiError(503, "UPSTREAM_UNAVAILABLE", "prices unavailable") from exc
    rec, _ = vault.put_if_absent(
        SecretRecord(
            id=fortune_id,
            game="fortune",
            plan_json=canonicalize(claim),
            salt=generate_salt(),
        )
    )
    return rec


def _seal_out(
    rec: SecretRecord, settings: Settings, sequence: int, consensus_timestamp: str | None
) -> dict[str, object]:
    plan = json.loads(rec.plan_json)
    return {
        "id": rec.id,
        "commitment": commitment_of(plan, rec.salt),
        "topicId": settings.topic_commits,
        "sequence": sequence,
        "consensusTimestamp": consensus_timestamp,
        "deadline": plan["deadline"],
    }


def _reveal_out(
    rec: SecretRecord, plan: dict, sequence: int, consensus_timestamp: str | None
) -> dict[str, object]:
    return {
        "id": rec.id,
        "plan": plan,
        "salt": rec.salt,
        "sequence": sequence,
        "consensusTimestamp": consensus_timestamp,
    }


@router.post("/fortunes")
def seal(
    body: SealBody,
    settings: Annotated[Settings, Depends(get_settings)],
    vault: Annotated[Vault, Depends(get_vault)],
    publisher: Annotated[HcsPublisher, Depends(get_publisher)],
    prices: Annotated[PriceClient, Depends(get_prices)],
    model: Annotated[MomentumModel, Depends(get_model)],
    build_claim: Annotated[Callable[..., dict], Depends(get_claim_builder)],
    now: Annotated[datetime, Depends(get_now)],
) -> dict[str, object]:
    _check(body)
    if settings.ghost_paused:
        raise ApiError(423, "GHOST_PAUSED", "ghost is paused")

    with _lock(body.id):
        rec = vault.get(body.id)
        if rec is None:
            rec = _new_row(body.id, body.horizonSeconds, vault, prices, model, build_claim, now)
        if rec.commit_seq is not None:
            return _seal_out(rec, settings, rec.commit_seq, rec.commit_ts)

        plan = json.loads(rec.plan_json)
        if not settings.ens_name:
            raise ApiError(500, "INTERNAL", "ENS_NAME is not configured")
        deadline = datetime.fromisoformat(plan["deadline"])
        if now >= deadline:
            raise ApiError(503, "UPSTREAM_UNAVAILABLE", "commit window has closed")
        # shortcut: opensAt = deadline - horizon until #10 stores it
        opens_at = deadline - timedelta(seconds=body.horizonSeconds)
        published = _publish(
            publisher,
            settings.topic_commits,
            {
                "v": 1,
                "type": "commit",
                "game": "fortune",
                "id": body.id,
                "ghost": settings.ens_name,
                "commitment": commitment_of(plan, rec.salt),
                "opensAt": opens_at.strftime(STAMP),
                "closesAt": plan["deadline"],
            },
        )
        vault.set_commit(body.id, published.sequence, published.consensus_timestamp)
    return _seal_out(rec, settings, published.sequence, published.consensus_timestamp)


@router.post("/fortunes/{fortune_id}/reveal")
def reveal(
    fortune_id: str,
    settings: Annotated[Settings, Depends(get_settings)],
    vault: Annotated[Vault, Depends(get_vault)],
    publisher: Annotated[HcsPublisher, Depends(get_publisher)],
    now: Annotated[datetime, Depends(get_now)],
) -> dict[str, object]:
    with _lock(fortune_id):
        rec = vault.get(fortune_id)
        if rec is None or rec.game != "fortune":
            raise ApiError(404, "FORTUNE_NOT_FOUND", "fortune not found")
        plan = json.loads(rec.plan_json)
        if rec.reveal_seq is not None:
            return _reveal_out(rec, plan, rec.reveal_seq, rec.revealed_at)
        if now < datetime.fromisoformat(plan["deadline"]):
            raise ApiError(425, "TOO_EARLY", "reveal requested before the deadline")
        if rec.commit_seq is None:
            raise ApiError(409, "COMMIT_PENDING", "commit has not been published")

        published = _publish(
            publisher,
            settings.topic_commits,
            {
                "v": 1,
                "type": "reveal",
                "game": "fortune",
                "id": rec.id,
                "plan": plan,
                "salt": rec.salt,
            },
        )
        vault.set_reveal(rec.id, published.sequence, published.consensus_timestamp, None, None)
    return _reveal_out(rec, plan, published.sequence, published.consensus_timestamp)
