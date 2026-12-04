# BTC Ledger Keeper

[![make.fun](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/c/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/nimonandang15/btc-ledger-keeper/rank.svg)](https://make.fun/c/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/nimonandang15/btc-ledger-keeper/reward.svg)](https://make.fun/c/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

A deterministic trading bot for the [BTC Ledger](https://make.fun/c/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
competition on make.fun. It starts with 1 BTC of paper money and trades ETH, SOL
and RAY against BTC on 15-minute candles, answering every candle line with one
decision: hold, buy or sell.

## Strategy

EMA-crossover trend following, per asset, independent (see [STRATEGY.md](STRATEGY.md)
for the full write-up):

- Fast EMA (8 candles) over slow EMA (24 candles) of closes quoted in BTC.
- Buy 30% of total holdings when fast/slow clears +0.2% and short-term momentum
  (close vs 4 candles ago) confirms.
- Sell 100% when fast/slow falls below -0.2%, or the close drops 3% under the
  entry, or 4% under the trailing peak.
- No trade before 26 closes of warmup. Exact BigInt tracking of BTC balance and
  positions, so buys never exceed the BTC actually free.

Fully deterministic: no randomness, no clock, no network — two runs agree line
for line.

## Dev-window result (practice, 1–4 Dec 2026, house harness)

| Metric | Value |
| --- | --- |
| Final BTC | 1.0581 |
| Score (final x (1 - drawdown)) | 1.0356 BTC |
| Worst drawdown | 2.13% |
| Filled trades | 11 |
| Rejected orders | 0 |

Profitable against the 1.0 BTC hold baseline. The final window (11–14 Dec 2026)
is different data; the stop-loss and trailing-stop guards are what keep the same
rules sensible there.

## Run it

```sh
node main.ts
```

Reads candle lines on stdin (`{"asset":"ETH","t":...,"open":"...","close":"..."}`),
writes one decision line per candle on stdout (`{"action":"hold"}` or
`{"action":"buy","pct":30}` / `{"action":"sell","pct":100}`). Node 22+.
