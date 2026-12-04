import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

import ghost.routes
from ghost.app import create_app
from ghost.config import Settings, get_settings

PROBE = """
from fastapi import APIRouter

router = APIRouter()


@router.get("/probe")
def probe() -> dict[str, bool]:
    return {"found": True}
"""


@pytest.fixture
def probe_route(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    (tmp_path / "probe.py").write_text(PROBE)
    monkeypatch.setattr(ghost.routes, "__path__", [str(tmp_path), *ghost.routes.__path__])
    monkeypatch.delitem(sys.modules, "ghost.routes.probe", raising=False)


def test_new_router_module_is_mounted(probe_route: None) -> None:
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: Settings(
        _env_file=None, internal_token="secret"
    )
    client = TestClient(app)
    assert client.get("/probe").status_code == 401
    response = client.get("/probe", headers={"x-internal-token": "secret"})
    assert response.json() == {"found": True}


def test_health_router_is_discovered() -> None:
    assert TestClient(create_app()).get("/health").status_code == 200
