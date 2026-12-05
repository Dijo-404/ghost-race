import base64
import json
from collections.abc import Mapping
from dataclasses import dataclass, field
from functools import lru_cache
from typing import Annotated, Any, Protocol
from urllib.parse import urljoin, urlsplit, urlunsplit

import httpx
from fastapi import Depends
from hiero_sdk_python import (
    AccountId,
    Client,
    Network,
    PrivateKey,
    TopicId,
    TopicMessageSubmitTransaction,
    TransactionRecordQuery,
)
from hiero_sdk_python.exceptions import MaxAttemptsError, PrecheckError, ReceiptStatusError

from ghost.config import Settings, get_settings

HCS_MAX_BYTES = 1024


class HcsError(Exception):
    pass


@dataclass(frozen=True)
class Published:
    sequence: int
    consensus_timestamp: str


@dataclass(frozen=True)
class TopicMessage:
    sequence: int
    consensus_timestamp: str
    body: dict = field(default_factory=dict)


class HcsPublisher(Protocol):
    def publish(self, topic_id: str, body: Mapping[str, Any]) -> Published: ...


def encode_body(body: Mapping[str, Any]) -> bytes:
    data = json.dumps(body, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    if len(data) > HCS_MAX_BYTES:
        raise HcsError("message_too_large")
    return data


class HederaPublisher:
    def __init__(self, network: str, account_id: str, private_key: str) -> None:
        self._network = network
        self._account = AccountId.from_string(account_id)
        self._key = PrivateKey.from_string_ecdsa(private_key)
        self._client: Client | None = None

    def publish(self, topic_id: str, body: Mapping[str, Any]) -> Published:
        data = encode_body(body)
        return self._submit(topic_id, data)

    def _operator_client(self) -> Client:
        if self._client is None:
            self._client = Client(Network(self._network))
            self._client.set_operator(self._account, self._key)
        return self._client

    def _submit(self, topic_id: str, data: bytes) -> Published:
        client = self._operator_client()
        tx = (
            TopicMessageSubmitTransaction()
            .set_topic_id(TopicId.from_string(topic_id))
            .set_message(data)
        )
        try:
            receipt = tx.execute(client, validate_status=True)
        except (PrecheckError, ReceiptStatusError, MaxAttemptsError) as exc:
            raise HcsError("publish_failed") from exc
        record = TransactionRecordQuery().set_transaction_id(tx.transaction_id).execute(client)
        stamp = record.consensus_timestamp
        return Published(
            sequence=receipt.topic_sequence_number,
            consensus_timestamp=f"{stamp.seconds}.{stamp.nanos:09d}",
        )


class MirrorReader:
    def __init__(self, base_url: str, http: httpx.Client | None = None) -> None:
        self._base_url = base_url.rstrip("/")
        self._http = http or httpx.Client(timeout=10)

    def messages(self, topic_id: str, after_seq: int = 0) -> list[TopicMessage]:
        url: str | None = f"{self._base_url}/api/v1/topics/{topic_id}/messages"
        params: dict[str, str] | None = {"order": "asc"}
        if after_seq > 0:
            params["sequencenumber"] = f"gt:{after_seq}"
        out: list[TopicMessage] = []
        seen: set[str] = set()
        last_seq = after_seq
        while url:
            response = self._http.get(url, params=params)
            if response.status_code != 200:
                raise HcsError("mirror_unavailable")
            page = response.json()
            for item in page.get("messages", []):
                seq = item.get("sequence_number")
                if not isinstance(seq, int) or seq <= last_seq:
                    raise HcsError("bad_response")
                last_seq = seq
                message = _parse(item)
                if message is not None:
                    out.append(message)
            next_link = (page.get("links") or {}).get("next")
            url = self._next_url(topic_id, next_link) if next_link else None
            if url in seen:
                raise HcsError("bad_response")
            seen.add(url)
            params = None
        return out

    def _next_url(self, topic_id: str, link: str) -> str:
        base = urlsplit(self._base_url)
        target = urlsplit(urljoin(self._base_url + "/", link))
        path = f"{base.path.rstrip('/')}/api/v1/topics/{topic_id}/messages"
        if (target.scheme, target.netloc) != (base.scheme, base.netloc) or target.path != path:
            raise HcsError("bad_response")
        return urlunsplit(target)


def _parse(item: dict) -> TopicMessage | None:
    try:
        body = json.loads(base64.b64decode(item["message"]).decode("utf-8"))
    except (ValueError, KeyError, TypeError):
        return None
    if not isinstance(body, dict):
        return None
    return TopicMessage(item["sequence_number"], item["consensus_timestamp"], body)


class FakeHcs:
    def __init__(self, base_seconds: int = 1_700_000_000) -> None:
        self._base = base_seconds
        self._topics: dict[str, list[TopicMessage]] = {}

    def publish(self, topic_id: str, body: Mapping[str, Any]) -> Published:
        stored = json.loads(encode_body(body))
        log = self._topics.setdefault(topic_id, [])
        seq = len(log) + 1
        stamp = f"{self._base + seq}.000000000"
        log.append(TopicMessage(seq, stamp, stored))
        return Published(seq, stamp)

    def messages(self, topic_id: str, after_seq: int = 0) -> list[TopicMessage]:
        return [m for m in self._topics.get(topic_id, []) if m.sequence > after_seq]


@lru_cache
def _hedera(network: str, account_id: str, private_key: str) -> HederaPublisher:
    return HederaPublisher(network, account_id, private_key)


def get_publisher(settings: Annotated[Settings, Depends(get_settings)]) -> HcsPublisher:
    return _hedera(settings.hedera_network, settings.ghost_account_id, settings.ghost_private_key)
