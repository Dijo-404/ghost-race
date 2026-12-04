import json
import threading
from datetime import UTC, datetime, timedelta
from functools import lru_cache
from pathlib import Path
from typing import Annotated, Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel

from ghost.brain.momentum import MomentumModel
from ghost.brain.plan import build_plan
from ghost.config import Settings, get_settings
from ghost.errors import ApiError
from ghost.hcs import HcsPublisher, Published, get_publisher
from ghost.prices import PriceClient, PricesUnavailable, get_prices
from ghost.seal import canonicalize, commitment_of, generate_salt
from ghost.swap import SwapClient, get_swap_client
from ghost.vault import SecretRecord, Vault, get_vault

router = APIRouter()

STAMP = "%Y-%m-%dT%H:%M:%SZ"
ROUND_STAMP = "r-%Y-%m-%dT%H:%MZ"
COEFFICIENTS = Path(__file__).resolve().parents[1] / "brain" / "coefficients.json"
_locks: dict[str, threading.Lock] = {}
_locks_guard = threading.Lock()


class CommitBody(BaseModel):
    game: Literal["race"]
    id: str
    opensAt: str
    closesAt: str


class RevealBody(BaseModel):
    game: Literal["race"]
    id: str


@lru_cache
def get_model() -> MomentumModel:
    return MomentumModel(COEFFICIENTS)


def get_now() -> datetime:
    return datetime.now(UTC)


def _invalid() -> ApiError:
    return ApiError(422, "invalid_request", "request failed validation")


def _stamp(text: str, fmt: str) -> datetime:
    try:
        parsed = datetime.strptime(text, fmt).replace(tzinfo=UTC)
    except ValueError:
        raise _invalid() from None
    if parsed.strftime(fmt) != text:
        raise _invalid()
    return parsed


def _round_open(round_id: str) -> datetime:
    opens = _stamp(round_id, ROUND_STAMP)
    if opens.minute % 5:
        raise _invalid()
    return opens


def _round_lock(round_id: str) -> threading.Lock:
    # shortcut: in-process lock, one ghost instance; use a vault row lock before scaling out
    with _locks_guard:
        return _locks.setdefault(round_id, threading.Lock())


def _publish(publisher: HcsPublisher, topic: str, body: dict) -> Published:
    try:
        return publisher.publish(topic, body)
    except Exception as exc:
        raise ApiError(
            503, "UPSTREAM_UNAVAILABLE", "could not publish to the commit topic"
        ) from exc


def _plan(prices: PriceClient, model: MomentumModel, settings: Settings) -> dict:
    try:
        p_up = model.predict_p_up(prices.latest(60))
    except (PricesUnavailable, ValueError) as exc:
        raise ApiError(503, "UPSTREAM_UNAVAILABLE", "prices unavailable") from exc
    return build_plan(p_up, settings.max_swap_usd)


def _round(vault: Vault, round_id: str) -> SecretRecord:
    rec = vault.get(round_id)
    if rec is None:
        raise ApiError(404, "ROUND_NOT_FOUND", "round not found")
    return rec


def _swap_outcome(
    rec: SecretRecord,
    plan: dict,
    settings: Settings,
    vault: Vault,
    swap: SwapClient,
    now: datetime,
) -> tuple[str | None, str | None]:
    if rec.swap_tx is not None or rec.swap_error is not None:
        return rec.swap_tx, rec.swap_error
    if rec.swap_attempted_at is not None:
        return None, "swap_outcome_unknown"
    if plan["dir"] == "FLAT" or plan["sizeUsd"] == 0:
        return None, "not_planned"
    if settings.ghost_paused:
        return None, "ghost_paused"
    vault.mark_swap_attempt(rec.id, now.strftime(STAMP))
    result = swap.execute(rec.id, plan["dir"], plan["sizeUsd"], plan["maxSlipBps"])
    if result.swap_tx is None and result.error is None:
        return None, "swap_outcome_unknown"
    return result.swap_tx, result.error


@router.post("/commit")
def commit(
    body: CommitBody,
    settings: Annotated[Settings, Depends(get_settings)],
    vault: Annotated[Vault, Depends(get_vault)],
    publisher: Annotated[HcsPublisher, Depends(get_publisher)],
    prices: Annotated[PriceClient, Depends(get_prices)],
    model: Annotated[MomentumModel, Depends(get_model)],
    now: Annotated[datetime, Depends(get_now)],
) -> dict[str, object]:
    opens = _round_open(body.id)
    if _stamp(body.opensAt, STAMP) != opens:
        raise _invalid()
    if _stamp(body.closesAt, STAMP) != opens + timedelta(seconds=settings.round_seconds):
        raise _invalid()

    with _round_lock(body.id):
        rec = vault.get(body.id)
        if rec is not None and rec.commit_seq is not None:
            return _commit_out(
                body.id, rec.salt, rec.plan_json, settings, rec.commit_seq, rec.commit_ts
            )
        if rec is None and settings.ghost_paused:
            raise ApiError(423, "GHOST_PAUSED", "ghost is paused")
        if now >= opens:
            raise ApiError(409, "TOO_LATE", "commit requested at or after opensAt")
        if not settings.ens_name:
            raise ApiError(500, "INTERNAL", "ENS_NAME is not configured")
        if rec is None:
            plan = _plan(prices, model, settings)
            rec, _ = vault.put_if_absent(
                SecretRecord(
                    id=body.id,
                    game="race",
                    plan_json=canonicalize(plan),
                    salt=generate_salt(),
                )
            )
        commitment = commitment_of(json.loads(rec.plan_json), rec.salt)
        published = _publish(
            publisher,
            settings.topic_commits,
            {
                "v": 1,
                "type": "commit",
                "game": "race",
                "id": body.id,
                "ghost": settings.ens_name,
                "commitment": commitment,
                "opensAt": opens.strftime(STAMP),
                "closesAt": (opens + timedelta(seconds=settings.round_seconds)).strftime(STAMP),
            },
        )
        vault.set_commit(body.id, published.sequence, published.consensus_timestamp)
    return _commit_out(
        body.id,
        rec.salt,
        rec.plan_json,
        settings,
        published.sequence,
        published.consensus_timestamp,
    )


def _commit_out(
    round_id: str,
    salt: str,
    plan_json: str,
    settings: Settings,
    sequence: int,
    consensus_timestamp: str | None,
) -> dict[str, object]:
    return {
        "id": round_id,
        "commitment": commitment_of(json.loads(plan_json), salt),
        "topicId": settings.topic_commits,
        "sequence": sequence,
        "consensusTimestamp": consensus_timestamp,
    }


@router.post("/reveal")
def reveal(
    body: RevealBody,
    settings: Annotated[Settings, Depends(get_settings)],
    vault: Annotated[Vault, Depends(get_vault)],
    publisher: Annotated[HcsPublisher, Depends(get_publisher)],
    swap: Annotated[SwapClient, Depends(get_swap_client)],
    now: Annotated[datetime, Depends(get_now)],
) -> dict[str, object]:
    opens = _round_open(body.id)
    closes = opens + timedelta(seconds=settings.round_seconds)

    with _round_lock(body.id):
        rec = _round(vault, body.id)
        if rec.reveal_seq is not None:
            return _reveal_out(
                rec.id,
                json.loads(rec.plan_json),
                rec.salt,
                rec.swap_tx,
                rec.swap_error,
                rec.reveal_seq,
                rec.revealed_at,
            )
        if now < closes:
            raise ApiError(425, "TOO_EARLY", "reveal requested before closesAt")
        if rec.commit_seq is None:
            raise ApiError(409, "COMMIT_PENDING", "commit has not been published")

        plan = json.loads(rec.plan_json)
        swap_tx, swap_error = _swap_outcome(rec, plan, settings, vault, swap, now)
        vault.set_swap_result(rec.id, swap_tx, swap_error)
        published = _publish(
            publisher,
            settings.topic_commits,
            {
                "v": 1,
                "type": "reveal",
                "game": "race",
                "id": rec.id,
                "plan": plan,
                "salt": rec.salt,
                "swapTx": swap_tx,
                "swapError": swap_error,
            },
        )
        vault.set_reveal(
            rec.id, published.sequence, published.consensus_timestamp, swap_tx, swap_error
        )
    return _reveal_out(
        rec.id,
        plan,
        rec.salt,
        swap_tx,
        swap_error,
        published.sequence,
        published.consensus_timestamp,
    )


def _reveal_out(
    round_id: str,
    plan: dict,
    salt: str,
    swap_tx: str | None,
    swap_error: str | None,
    sequence: int,
    consensus_timestamp: str | None,
) -> dict[str, object]:
    return {
        "id": round_id,
        "plan": plan,
        "salt": salt,
        "swapTx": swap_tx,
        "swapError": swap_error,
        "sequence": sequence,
        "consensusTimestamp": consensus_timestamp,
    }
