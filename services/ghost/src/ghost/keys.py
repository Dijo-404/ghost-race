from hiero_sdk_python import PrivateKey


def load_key(value: str) -> PrivateKey:
    raw = value.strip().removeprefix("0x")
    if raw.startswith("30") and len(raw) > 64:
        return PrivateKey.from_string_der(raw)
    return PrivateKey.from_string_ecdsa(raw)
