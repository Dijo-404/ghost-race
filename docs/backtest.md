# Ghost brain backtest

Walk-forward backtest of the ghost's `pUp` candidates on 1-minute ETH/USDC closes. It decides whether AlphaProof's model beats the momentum baseline out of sample, as `docs/spec.md` "Ghost brain" requires.

## Status

**AlphaProof was skipped.** The Classic submission contains no AlphaProof model, weights or feature code. The bundled `services/ghost/backtest/data/sample.csv` is synthetic and checks that the walk-forward harness runs.

A separate research check used 60 days of Coinbase Exchange ETH/USD one-minute closes, from 2026-10-06 to 2026-12-05. It used non-overlapping five-minute samples and fit logistic regression on the preceding five-minute return, with a chronological split of 11,519 training and 5,760 test samples. The label was any strictly positive five-minute move. The race itself uses ETH/USDC quotes and the three-basis-point flat band.

| Candidate | Held-out samples | Accuracy | Brier score |
| --- | ---: | ---: | ---: |
| Fitted five-minute model | 5,760 | 53.5% | 0.2497 |
| Fixed 50% probability | 5,760 | — | 0.2500 |

The Brier improvement was 0.0003. The check did not estimate trading returns after fees and slippage. Production keeps the existing FLAT behavior.

## Run it

```bash
cd services/ghost
uv run python -m backtest path/to/real.csv    # writes backtest/out/coefficients.json and prints the result as JSON
uv run pytest backtest/tests
```

The CSV has a header `ts,close`. `ts` is ISO 8601 with a UTC offset; `close` is a positive number. Duplicate timestamps and non-numeric closes are rejected.

## Method

- **Label.** `move_bps` is the 5-minute move from close(t) to close(t+5m), in integer basis points, rounded half away from zero using exact decimal arithmetic. `y = 1` when `move_bps > 3`, which matches `docs/contracts/protocol.md` "Scoring". A sample is kept only when rows t and t+5m both fall in the same window.
- **Features.** Candidates see only closes at or before t. Momentum needs the 16 one-minute rows from t-15m to t; a sample with any of them missing is counted in `skipped_no_history`.
- **Walk-forward.** 14-day sliding train window, 1-day test window, 1-day step, last 28 test days. Each window refits every candidate from scratch. Data shorter than 42 days raises `ValueError`.
- **Candidates.**
  - `naive`: the UP base rate of the training labels.
  - `momentum`: `pUp = sigmoid(a + b*r)` with `r = 10,000 × (close(t)/close(t-15m) - 1)`, fitted by batch gradient descent.
  - `alphaproof`: stub in `backtest/candidates.py`. It raises `NotImplementedError` and is listed under `skipped`.
- **Metrics.** Scored on test samples only, pooled and per window, each with `n`.
  - Hit rate: `(pUp >= 0.5) == y`.
  - Brier: `mean((pUp - y)^2)`.
  - Calibration: 10 bins by `min(int(pUp*10), 9)`, each with its own `n`, mean `pUp` and observed UP frequency. Empty bins are null.

## Decision rule

From `docs/spec.md`: ship AlphaProof only if its Brier score beats momentum on held-out data. Otherwise ship momentum and say so in the README. Hit rate and calibration are reported beside Brier. The verdict depends on the real data. It is not written from the fixture.

## Hand-off

`backtest/out/coefficients.json` holds `a`, `b` and `window_end` from the final momentum fit. It is generated from `sample.csv` until the real CSV is run. Do not copy it into `services/ghost/src/ghost/brain/` until it comes from the real data. The copy is the follow-up after #12 lands.

## Limits

- A small sample proves nothing about long-run skill. The profile page shows `n` beside every metric.
- Momentum fitting is pure Python and takes about a minute per full run.
- The calibration plot in the spec is a table here. An SVG is not produced.
