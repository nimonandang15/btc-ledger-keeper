// BTC Ledger keeper: a deterministic EMA-crossover trend bot for agent-fun/btc-ledger/v1.
//
// It starts with 1 BTC of paper money and trades ETH, SOL and RAY against BTC on
// 15-minute candles. Each candle line is answered with exactly one decision:
// hold, buy N or sell N, where N is a whole percent of total holdings (20-100).
// Every trade fills at the next candle's open and pays a 0.3% fee, so the bot only
// trades on a confirmed trend and cuts losers fast: the score is final BTC times
// one minus the worst drawdown, so a deep drawdown costs as much as a lost trade.
//
// Strategy, per asset, independent:
//   - Fast EMA (8 candles, 2h) over the slow EMA (24 candles, 6h) of closes.
//   - Buy 30% of total holdings when fast/slow is more than +0.2% above 1 and the
//     close is above the close 4 candles ago (short-term momentum confirms).
//   - Sell 100% when fast/slow falls more than 0.2% below 1, or the close drops
//     3% under the entry open, or 4% under the trailing peak since entry.
//   - No trade before 26 closes of warmup, so the slow EMA has settled.
//
// The bot tracks its own BTC balance and positions exactly (BigInt pBTC), the way
// the replay does: a buy decided on a line fills at the next candle's open, a sell
// the same, and an order whose asset has no candle at the next step never fills.
// That keeps every buy inside the BTC actually available, so no order is rejected
// for insufficient funds.
//
// Determinism: no randomness, no clock, no network, no environment. Every decision
// is a pure function of the candle lines seen so far, so two runs agree line for
// line. Prices are compared as BigInt where the replay's arithmetic needs exactness
// and as plain numbers only for the EMA ratios, which are deterministic in doubles.

const STEP_MS = 15 * 60_000;
const QTY_PER_UNIT = 1_000_000_000_000n;
const START_PBTC = 1_000_000_000_000n;
const FEE_NUM = 9_970n;
const FEE_DEN = 10_000n;

const FAST_LEN = 8;
const SLOW_LEN = 24;
const WARMUP = SLOW_LEN + 2;
const BUY_PCT = 30;
const ENTRY_THR = 0.002;
const EXIT_THR = -0.002;
const STOP_LOSS = 0.03;
const TRAIL_DROP = 0.04;
const MOM_LOOKBACK = 4;

const HOLD = '{"action":"hold"}\n';

/** One asset's view: its EMAs, its position, and the order decided on its last line. */
interface AssetView {
  emaFast: number | null;
  emaSlow: number | null;
  closes: number[];
  qty: bigint;
  latest: bigint;
  pending: { side: 'buy' | 'sell'; spend: bigint; qty: bigint; t: number } | null;
  entry: bigint;
  peak: bigint;
}

const views = new Map<string, AssetView>();
let btc = START_PBTC;

function viewOf(asset: string): AssetView {
  let v = views.get(asset);
  if (v === undefined) {
    v = { emaFast: null, emaSlow: null, closes: [], qty: 0n, latest: 0n, pending: null, entry: 0n, peak: 0n };
    views.set(asset, v);
  }
  return v;
}

/** Floor of (x * 9970 / 10000): what remains of an amount after the 0.3% fee. */
function afterFee(x: bigint): bigint {
  return (x * FEE_NUM) / FEE_DEN;
}

/** Total holdings: the BTC balance plus every position at its latest close, no fee. */
function equity(): bigint {
  let e = btc;
  for (const v of views.values()) {
    if (v.qty > 0n) e += (v.qty * v.latest) / QTY_PER_UNIT;
  }
  return e;
}

/** BTC free to spend: the balance less the spend of buys still waiting to fill. */
function availableBtc(): bigint {
  let waiting = 0n;
  for (const v of views.values()) {
    if (v.pending !== null && v.pending.side === 'buy') waiting += v.pending.spend;
  }
  return btc - waiting;
}

/**
 * Every line of stdin, split on "\n" alone and decoded as UTF-8: a "\r" stays inside its line
 * (the replay never sends one), an empty line is a line, and a last line with no newline is
 * yielded too. Each is answered before the next is read on.
 */
async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

/**
 * The decision for one candle line. A line it cannot read (never sent by the replay: not
 * JSON, a price that is not a U64 decimal of at most 20 digits) is answered hold, so the
 * bot stays in lockstep whatever comes.
 */
function decide(line: string): string {
  let c: { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD;
  }
  if (c === null || typeof c !== 'object') return HOLD;
  const { asset, t, open, close } = c;
  if (typeof asset !== 'string' || !Number.isSafeInteger(t) || typeof open !== 'string' || typeof close !== 'string' || !/^[0-9]{1,20}$/.test(open) || !/^[0-9]{1,20}$/.test(close)) return HOLD;
  const v = viewOf(asset);
  const o = BigInt(open);
  const k = BigInt(close);

  // The order decided on this asset's previous line filled at this candle's open only
  // when this is the very next step; a later line means the asset had no candle at the
  // next step and the order was rejected, so nothing changed either way.
  if (v.pending !== null) {
    if ((t as number) === v.pending.t + STEP_MS) {
      if (v.pending.side === 'buy') {
        const bought = (afterFee(v.pending.spend) * QTY_PER_UNIT) / o;
        if (bought > 0n) {
          btc -= v.pending.spend;
          v.qty += bought;
          v.entry = o;
          v.peak = o;
        }
      } else {
        const sold = v.pending.qty <= v.qty ? v.pending.qty : v.qty;
        if (sold > 0n) {
          const gross = (sold * o) / QTY_PER_UNIT;
          btc += afterFee(gross);
          v.qty -= sold;
        }
      }
    }
    v.pending = null;
  }
  v.latest = k;

  // EMA update on closes, as plain numbers: deterministic, and only the ratios decide.
  const closeNum = Number(k);
  const kf = 2 / (FAST_LEN + 1);
  const ks = 2 / (SLOW_LEN + 1);
  v.emaFast = v.emaFast === null ? closeNum : closeNum * kf + v.emaFast * (1 - kf);
  v.emaSlow = v.emaSlow === null ? closeNum : closeNum * ks + v.emaSlow * (1 - ks);
  v.closes.push(closeNum);
  if (v.closes.length > 200) v.closes.shift();
  if (v.qty > 0n && k > v.peak) v.peak = k;

  const n = v.closes.length;
  if (n < WARMUP || v.emaFast === null || v.emaSlow === null) return HOLD;
  const ratio = v.emaFast / v.emaSlow - 1;

  // Exit a held position: the trend flipped down, or the stop-loss or trailing stop hit.
  if (v.qty > 0n) {
    const stopHit = v.entry > 0n && Number(k) < Number(v.entry) * (1 - STOP_LOSS);
    const trailHit = v.peak > 0n && Number(k) < Number(v.peak) * (1 - TRAIL_DROP);
    if (ratio < EXIT_THR || stopHit || trailHit) {
      v.pending = { side: 'sell', spend: 0n, qty: v.qty, t: t as number };
      return '{"action":"sell","pct":100}\n';
    }
    return HOLD;
  }

  // Enter: fast EMA above slow by the entry threshold, with short-term momentum up.
  const mom = n > MOM_LOOKBACK ? closeNum / v.closes[n - 1 - MOM_LOOKBACK] - 1 : 0;
  if (ratio > ENTRY_THR && mom > 0) {
    const e = equity();
    if (e <= 0n) return HOLD;
    let pct = BUY_PCT;
    const spend = (e * BigInt(pct)) / 100n;
    const free = availableBtc();
    if (spend > free) {
      pct = Number((free * 100n) / e);
      if (pct < 20) return HOLD;
    }
    v.pending = { side: 'buy', spend: (e * BigInt(pct)) / 100n, qty: 0n, t: t as number };
    return `{"action":"buy","pct":${pct}}\n`;
  }
  return HOLD;
}

for await (const line of stdinLines()) {
  // Wait for the pipe to take the answer before reading on: one line out per line in, in lockstep.
  if (!process.stdout.write(decide(line))) await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
}
