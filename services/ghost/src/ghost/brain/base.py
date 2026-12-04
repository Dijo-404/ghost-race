from collections.abc import Sequence
from typing import Protocol

from ghost.prices import Sample


class Model(Protocol):
    name: str

    def predict_p_up(self, samples: Sequence[Sample]) -> float: ...
