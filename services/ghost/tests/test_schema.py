import os
import threading

import pytest
from sqlalchemy import inspect

from ghost.db import init_schema, make_engine, metadata


def test_concurrent_schema_init_does_not_collide():
    url = os.environ.get("GHOST_TEST_DATABASE_URL")
    if not url:
        pytest.skip("GHOST_TEST_DATABASE_URL not set")
    engine = make_engine(url)
    metadata.drop_all(engine)
    errors: list[BaseException] = []

    def run() -> None:
        try:
            init_schema(engine)
        except BaseException as exc:
            errors.append(exc)

    threads = [threading.Thread(target=run) for _ in range(8)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert errors == []
    assert set(inspect(engine).get_table_names()) >= {t.name for t in metadata.sorted_tables}
