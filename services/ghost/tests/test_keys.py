import pytest
from hiero_sdk_python import PrivateKey

from ghost.keys import load_key


def test_der_ecdsa_key_loads():
    key = PrivateKey.generate_ecdsa()
    assert load_key(key.to_string_der()).to_string_der() == key.to_string_der()


def test_raw_ecdsa_hex_loads_with_or_without_prefix():
    key = PrivateKey.generate_ecdsa()
    raw = key.to_string_ecdsa_raw()
    assert load_key(raw).to_string_der() == key.to_string_der()
    assert load_key("0x" + raw).to_string_der() == key.to_string_der()


def test_der_ed25519_key_loads():
    key = PrivateKey.generate_ed25519()
    assert load_key(key.to_string_der()).to_string_der() == key.to_string_der()


@pytest.mark.parametrize("bad", ["", "zz", "30" + "00" * 10, "ab" * 20])
def test_bad_key_is_refused(bad):
    with pytest.raises(ValueError):
        load_key(bad)
