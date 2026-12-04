from __future__ import annotations

from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from ghost.fortune.claim import Core

TEMPLATES = (
    "The cards say ETH will be {side} ${threshold} at {deadline}. Your ex is not in it.",
    "A ghost never gives advice. ETH will be {side} ${threshold} at {deadline}.",
    "Ghost's fortune: ETH ends {side} ${threshold} at {deadline}. Spirits: sure, often wrong.",
)


def template_text(core: Core, index: int) -> str:
    side = "lower than" if core.cmp == "lt" else "higher than"
    return TEMPLATES[index % len(TEMPLATES)].format(
        side=side, threshold=core.threshold, deadline=core.deadline
    )


def llm_text(core: Core) -> str:
    raise NotImplementedError("no LLM joke wrapper is wired yet")
