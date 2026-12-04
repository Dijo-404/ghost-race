import dataclasses
import json
import sys
from pathlib import Path

from backtest.candidates import AlphaProofCandidate, MomentumCandidate, NaiveCandidate
from backtest.data import load_rows
from backtest.harness import run, write_coefficients

HERE = Path(__file__).parent


def main(argv: list[str]) -> None:
    data = argv[1] if len(argv) > 1 else HERE / "data" / "sample.csv"
    result = run(load_rows(data), [NaiveCandidate(), MomentumCandidate(), AlphaProofCandidate()])
    write_coefficients(HERE / "out" / "coefficients.json", result)
    print(json.dumps(dataclasses.asdict(result), indent=2, default=str))


if __name__ == "__main__":
    main(sys.argv)
