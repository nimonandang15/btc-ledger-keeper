# Strategy: EMA-crossover trend keeper

## The game

The bot starts with 1 BTC of paper money and trades ETH, SOL and RAY against BTC
on 15-minute candles. Each candle line gets exactly one decision — hold, buy N%
or sell N% of total holdings — which fills at the next candle's open with a 0.3%
fee. Score = final BTC x (1 - worst drawdown), so a trade has to earn its fee
twice over and a deep drawdown is as costly as a losing trade.

## The rules the bot follows

Per asset, independent, no cross-asset signals:

1. **Trend filter.** Fast EMA (8 candles, 2 hours) over slow EMA (24 candles,
   6 hours) of the asset's closes, quoted in BTC.
2. **Enter.** Buy 30% of total holdings when fast/slow is more than +0.2% above 1
   and the close is above the close 4 candles ago (short-term momentum confirms
   the crossover, so chop does not trigger entries).
3. **Exit.** Sell 100% of the position when fast/slow falls more than 0.2% below
   1, or the close drops 3% under the entry open (stop-loss), or 4% under the
   trailing peak since entry (trailing stop).
4. **Warmup.** No trade before 26 closes, so the slow EMA has settled.
5. **Sizing discipline.** The bot tracks its own BTC balance and positions
   exactly (integer pBTC), the way the replay does, and never spends more BTC
   than is actually free after pending buys — so no buy is rejected for
   insufficient funds. If a 30% buy would exceed free BTC, it shrinks to what
   fits (never below the 20% minimum trade size); otherwise it holds.

## Why this shape

- 15-minute alt/BTC ratios drift in multi-hour trends and chop in between.
  An 8/24 EMA crossover with a 0.2% dead band only fires on a confirmed move,
  and 30% sizing keeps at most three positions open without ever overcommitting
  the BTC balance.
- Exits are symmetric to entries (same 0.2% band) plus two hard guards, so a
  position that turns is cut before it can carve a deep drawdown into the
  (1 - drawdown) multiplier.
- The bot is fully deterministic: no randomness, no clock, no network, no
  environment. Every decision is a pure function of the candle lines seen so
  far, so two runs agree line for line.

## Dev-window result (practice: 2026-12-01T00:15Z to 2026-12-04T00:00Z)

Final BTC 1.0581, worst drawdown 2.13%, score 1.0356 BTC, 11 filled trades,
0 rejected orders — profitable against the 1.0 BTC hold baseline. The final
window (11–14 Dec 2026) is different data; the guards above are what keep the
same rules sensible there.
