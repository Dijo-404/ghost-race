import base64
import json
import os
import time

import httpx
import pytest
from hiero_sdk_python import PrivateKey

from ghost import hcs
from ghost.config import Settings
from ghost.hcs import FakeHcs, HcsError, HederaPublisher, MirrorReader

TOPIC = "0.0.5001"
BASE = "https://mirror.test"


def pad_to(size: int) -> dict:
    # {"pad":""} is 10 bytes once serialised compactly
    return {"pad": "a" * (size - 10)}


def b64(text: str) -> str:
    return base64.b64encode(text.encode()).decode()


class FakeSdk:
    def __init__(self) -> None:
        self.calls: list[tuple[str, bytes]] = []

    def submit(self, topic_id: str, data: bytes) -> hcs.Published:
        self.calls.append((topic_id, data))
        return hcs.Published(1, "1.000000000")


@pytest.fixture
def publisher(monkeypatch: pytest.MonkeyPatch) -> tuple[HederaPublisher, FakeSdk]:
    key = PrivateKey.generate_ecdsa().to_string_ecdsa_raw()
    pub = HederaPublisher("testnet", "0.0.1234", key)
    sdk = FakeSdk()
    monkeypatch.setattr(HederaPublisher, "_submit", sdk.submit)
    return pub, sdk


def test_body_of_exactly_1024_bytes_is_accepted(publisher) -> None:
    pub, sdk = publisher
    pub.publish(TOPIC, pad_to(1024))
    assert len(sdk.calls) == 1
    assert len(sdk.calls[0][1]) == 1024


def test_body_of_1025_bytes_raises_before_sdk(publisher) -> None:
    pub, sdk = publisher
    with pytest.raises(HcsError, match="message_too_large"):
        pub.publish(TOPIC, pad_to(1025))
    assert sdk.calls == []


def test_limit_counts_utf8_bytes_not_characters() -> None:
    body = {"v": 1, "text": "🍪" * 250 + "x" * 10}  # 260 characters, 1,027 bytes
    assert len(body["text"]) < 1024 < len(json.dumps(body, ensure_ascii=False).encode())
    with pytest.raises(HcsError, match="message_too_large"):
        hcs.encode_body(body)


def test_non_ascii_body_is_encoded_as_utf8() -> None:
    data = hcs.encode_body({"v": 1, "text": "🍪"})
    assert data == '{"v":1,"text":"🍪"}'.encode()


def test_mirror_reader_decodes_follows_next_and_skips_non_json() -> None:
    first = f"/api/v1/topics/{TOPIC}/messages?sequencenumber=gt:1&order=asc&limit=2"
    second = f"/api/v1/topics/{TOPIC}/messages?sequencenumber=gt:3&order=asc&limit=2"
    pages = {
        "gt:0": {
            "messages": [
                {
                    "sequence_number": 1,
                    "consensus_timestamp": "1.000000000",
                    "message": b64('{"v":1,"type":"commit"}'),
                },
                {
                    "sequence_number": 2,
                    "consensus_timestamp": "2.000000000",
                    "message": b64("not json"),
                },
            ],
            "links": {"next": first},
        },
        "gt:1": {
            "messages": [
                {
                    "sequence_number": 3,
                    "consensus_timestamp": "3.000000000",
                    "message": b64("[1, 2]"),
                },
                {
                    "sequence_number": 4,
                    "consensus_timestamp": "4.000000000",
                    "message": b64('{"v":1,"type":"reveal"}'),
                },
            ],
            "links": {"next": second},
        },
        "gt:3": {
            "messages": [],
            "links": {"next": None},
        },
    }
    seen: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(str(request.url))
        assert request.url.path == f"/api/v1/topics/{TOPIC}/messages"
        return httpx.Response(200, json=pages[request.url.params.get("sequencenumber", "gt:0")])

    reader = MirrorReader(BASE, http=httpx.Client(transport=httpx.MockTransport(handler)))
    out = reader.messages(TOPIC)

    assert [(m.sequence, m.consensus_timestamp, m.body) for m in out] == [
        (1, "1.000000000", {"v": 1, "type": "commit"}),
        (4, "4.000000000", {"v": 1, "type": "reveal"}),
    ]
    assert len(seen) == 3


def test_mirror_reader_errors_on_bad_status() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(503)

    reader = MirrorReader(BASE, http=httpx.Client(transport=httpx.MockTransport(handler)))
    with pytest.raises(HcsError, match="mirror_unavailable"):
        reader.messages(TOPIC)


def _reader(handler) -> MirrorReader:
    return MirrorReader(BASE, http=httpx.Client(transport=httpx.MockTransport(handler)))


def _page(seqs: list[int], next_link: str | None) -> dict:
    messages = [
        {"sequence_number": s, "consensus_timestamp": f"{s}.000000000", "message": b64('{"v":1}')}
        for s in seqs
    ]
    return {"messages": messages, "links": {"next": next_link}}


@pytest.mark.parametrize(
    "link",
    [
        "https://evil.test/api/v1/topics/0.0.5001/messages?sequencenumber=gt:1&order=asc",
        "//evil.test/api/v1/topics/0.0.5001/messages?sequencenumber=gt:1&order=asc",
        "/api/v1/topics/0.0.9/messages?sequencenumber=gt:1&order=asc",
    ],
)
def test_mirror_reader_rejects_foreign_next_link(link: str) -> None:
    requested: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        requested.append(str(request.url))
        return httpx.Response(200, json=_page([1], link))

    with pytest.raises(HcsError, match="bad_response"):
        _reader(handler).messages(TOPIC)
    assert len(requested) == 1


def test_mirror_reader_rejects_repeated_next_link() -> None:
    link = f"/api/v1/topics/{TOPIC}/messages?sequencenumber=gt:1&order=asc"
    requested: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        requested.append(str(request.url))
        return httpx.Response(200, json=_page([len(requested)], link))

    with pytest.raises(HcsError, match="bad_response"):
        _reader(handler).messages(TOPIC)
    assert len(requested) == 2


def test_mirror_reader_rejects_sequence_that_does_not_increase() -> None:
    pages = {
        "gt:0": _page([1, 2], f"/api/v1/topics/{TOPIC}/messages?sequencenumber=gt:2&order=asc"),
        "gt:2": _page([2], None),
    }

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json=pages[request.url.params.get("sequencenumber", "gt:0")])

    with pytest.raises(HcsError, match="bad_response"):
        _reader(handler).messages(TOPIC)


def test_fake_hcs_round_trips_body_and_sequence() -> None:
    fake = FakeHcs()
    body = {"v": 1, "type": "commit", "commitment": "9f2c"}
    first = fake.publish(TOPIC, body)
    second = fake.publish(TOPIC, {"v": 1, "type": "reveal"})
    other = fake.publish("0.0.6", body)

    assert (first.sequence, second.sequence, other.sequence) == (1, 2, 1)
    assert first.consensus_timestamp < second.consensus_timestamp
    msgs = fake.messages(TOPIC)
    assert [(m.sequence, m.body) for m in msgs] == [(1, body), (2, {"v": 1, "type": "reveal"})]
    assert [m.sequence for m in fake.messages(TOPIC, after_seq=1)] == [2]


def test_fake_hcs_rejects_oversized_body() -> None:
    with pytest.raises(HcsError, match="message_too_large"):
        FakeHcs().publish(TOPIC, pad_to(1025))


def test_raw_hex_key_is_loaded_as_ecdsa(monkeypatch: pytest.MonkeyPatch) -> None:
    raw = PrivateKey.generate_ecdsa().to_string_ecdsa_raw()

    def no_client(*args, **kwargs):
        raise AssertionError("construction must not open a client")

    monkeypatch.setattr(hcs, "Client", no_client)
    pub = HederaPublisher("testnet", "0.0.1234", raw)
    key = pub._key.public_key()
    assert key.is_ecdsa()
    assert key.to_bytes_raw() == PrivateKey.from_string_ecdsa(raw).public_key().to_bytes_raw()
    assert key.to_bytes_raw() != PrivateKey.from_string_ed25519(raw).public_key().to_bytes_raw()


def test_get_publisher_builds_from_settings(monkeypatch: pytest.MonkeyPatch) -> None:
    key = PrivateKey.generate_ecdsa().to_string_ecdsa_raw()
    settings = Settings(
        _env_file=None, hedera_network="testnet", ghost_account_id="0.0.1234", ghost_private_key=key
    )
    publisher = hcs.get_publisher(settings)
    assert isinstance(publisher, HederaPublisher)
    assert hcs.get_publisher(settings) is publisher


@pytest.mark.skipif(
    os.getenv("GHOST_HCS_SMOKE") != "1", reason="needs testnet, set GHOST_HCS_SMOKE=1"
)
def test_smoke_publish_and_read_back() -> None:
    settings = Settings()
    publisher = HederaPublisher(
        settings.hedera_network, settings.ghost_account_id, settings.ghost_private_key
    )
    body = {"v": 1, "type": "commit", "smoke": True}
    published = publisher.publish(settings.topic_commits, body)
    reader = MirrorReader(settings.mirror_node_url)
    deadline = time.monotonic() + 60
    while True:
        found = reader.messages(settings.topic_commits, after_seq=published.sequence - 1)
        if any(m.sequence == published.sequence and m.body == body for m in found):
            return
        assert time.monotonic() < deadline, "message not visible on mirror node within 60s"
        time.sleep(3)


def test_failed_receipt_raises_instead_of_sequence_zero(monkeypatch: pytest.MonkeyPatch) -> None:
    from hiero_sdk_python.exceptions import ReceiptStatusError
    from hiero_sdk_python.response_code import ResponseCode

    seen: dict = {}

    class FailingSubmit:
        def set_topic_id(self, _topic):
            return self

        def set_message(self, _data):
            return self

        def execute(self, _client, validate_status=False):
            seen["validate_status"] = validate_status
            raise ReceiptStatusError(ResponseCode.INVALID_TOPIC_ID, None, None)

    monkeypatch.setattr(hcs, "TopicMessageSubmitTransaction", FailingSubmit)
    key = PrivateKey.generate_ecdsa().to_string_ecdsa_raw()
    pub = HederaPublisher("testnet", "0.0.1234", key)
    monkeypatch.setattr(pub, "_operator_client", lambda: object())
    with pytest.raises(HcsError, match="publish_failed"):
        pub._submit(TOPIC, b"{}")
    assert seen["validate_status"] is True
