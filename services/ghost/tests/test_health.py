from fastapi.testclient import TestClient

from ghost.app import create_app
from ghost.config import Settings, get_settings


def make_client(paused: bool) -> TestClient:
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: Settings(
        _env_file=None, ghost_paused=paused, internal_token="secret"
    )
    return TestClient(app)


def test_health_needs_no_token_and_reports_state() -> None:
    response = make_client(paused=False).get("/health")
    assert response.status_code == 200
    assert response.json() == {"ok": True, "paused": False, "version": "0.1.0"}


def test_health_reports_paused() -> None:
    assert make_client(paused=True).get("/health").json()["paused"] is True
