import json
import re
from pathlib import Path

import pytest

from ghost.seal import canonicalize, commitment_of, generate_salt

VECTORS_PATH = Path(__file__).resolve().parents[3] / "docs" / "test-vectors.json"
VECTORS = json.loads(VECTORS_PATH.read_text(encoding="utf-8"))


@pytest.mark.parametrize("vector", VECTORS["vectors"], ids=lambda v: v["name"])
def test_vector_matches(vector):
    assert canonicalize(vector["plan"]) == vector["canonical"]
    assert commitment_of(vector["plan"], vector["salt"]) == vector["commitment"]


@pytest.mark.parametrize("case", VECTORS["negative"], ids=lambda c: c["name"])
def test_negative_does_not_match(case):
    try:
        commitment = commitment_of(case["plan"], case["salt"])
    except ValueError:
        return
    assert commitment != case["claimedCommitment"]


def test_uppercased_salt_raises():
    case = next(c for c in VECTORS["negative"] if c["name"] == "salt-uppercased")
    with pytest.raises(ValueError):
        commitment_of(case["plan"], case["salt"])


@pytest.mark.parametrize(
    ("plan", "expected"),
    [
        ({"x": 5.0}, '{"x":5}'),
        ({"x": 0.0}, '{"x":0}'),
        ({"x": -0.0}, '{"x":0}'),
        ({"x": 0.0125}, '{"x":0.0125}'),
        ({"x": 999999999999999}, '{"x":999999999999999}'),
    ],
)
def test_number_trap_accepted(plan, expected):
    assert canonicalize(plan) == expected


@pytest.mark.parametrize(
    "plan",
    [
        {"x": 0.00001},
        {"x": 1e15},
        {"x": 1000000000000000},
        {"x": float("nan")},
        {"x": float("inf")},
        {"x": float("-inf")},
        {"x": 0.12345},
        {"nested": [{"deep": [1e-5]}]},
        {"nested": [[1e15]]},
    ],
)
def test_bad_numbers_raise(plan):
    with pytest.raises(ValueError):
        canonicalize(plan)


def test_bad_number_inside_list_raises_through_commitment():
    salt = generate_salt()
    with pytest.raises(ValueError):
        commitment_of({"xs": [1, 2.00001]}, salt)


@pytest.mark.parametrize("salt", ["a" * 63, "a" * 65, "A" * 64, "g" * 64, "a" * 64 + "\n"])
def test_bad_salt_raises(salt):
    with pytest.raises(ValueError):
        commitment_of({"dir": "UP"}, salt)


def test_key_order_does_not_change_output():
    salt = "ab" * 32
    forward = {"a": 1, "b": "x", "c": [1.5, {"y": 2, "z": 3}]}
    reverse = {"c": [1.5, {"z": 3, "y": 2}], "b": "x", "a": 1}
    assert canonicalize(forward) == canonicalize(reverse)
    assert commitment_of(forward, salt) == commitment_of(reverse, salt)


def test_generate_salt_is_64_lowercase_hex_and_random():
    first, second = generate_salt(), generate_salt()
    assert re.fullmatch(r"[0-9a-f]{64}", first)
    assert re.fullmatch(r"[0-9a-f]{64}", second)
    assert first != second
