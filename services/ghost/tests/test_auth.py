from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient

from ghost.auth import require_internal_token
from ghost.config import Settings, get_settings
from ghost.errors import register_error_handlers


def make_client(token: str) -> TestClient:
    app = FastAPI()
    register_error_handlers(app)

    @app.get("/secret", dependencies=[Depends(require_internal_token)])
    def secret() -> dict[str, bool]:
        return {"ok": True}

    app.dependency_overrides[get_settings] = lambda: Settings(_env_file=None, internal_token=token)
    return TestClient(app)


def test_missing_token_is_401_with_error_shape() -> None:
    response = make_client("secret").get("/secret")
    assert response.status_code == 401
    assert response.json() == {
        "error": {"code": "unauthorized", "message": "missing or invalid x-internal-token"}
    }


def test_wrong_token_is_401() -> None:
    response = make_client("secret").get("/secret", headers={"x-internal-token": "nope"})
    assert response.status_code == 401


def test_correct_token_passes() -> None:
    response = make_client("secret").get("/secret", headers={"x-internal-token": "secret"})
    assert response.status_code == 200


def test_unset_token_rejects_empty_header() -> None:
    response = make_client("").get("/secret", headers={"x-internal-token": ""})
    assert response.status_code == 401
