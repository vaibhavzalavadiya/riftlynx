import type { deltaDetail } from "./delta";

type Level = { price: number; size: number };
type Row = Record<string, unknown>;
type Print = { at: number; price: number; size: number; buy: boolean };
type Position = {
  at: number; mark: number; index: number | null; contracts: number; usd6h: number | null;
};
type Funding = { at: number; percent: number; hours: number | null };
const DEPTH = 10;
const WINDOW = 60_000;

function record(value: unknown): Row {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid data");
  return value as Row;
}

function number(value: unknown) {
  if (typeof value === "string" && value.trim()) value = Number(value);
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error("Invalid number");
  return value;
}

function positive(value: unknown) {
  const n = number(value);
  if (n <= 0) throw new Error("Expected a positive value");
  return n;
}

function timestamp(value: unknown, now: number) {
  // Both Delta channels use Unix microseconds. Store milliseconds throughout the terminal.
  const us = positive(value);
  const ms = Math.floor(us / 1000);
  if (!Number.isSafeInteger(us) || ms < 1e12 || ms > now + 5000) throw new Error("Invalid timestamp");
  return ms;
}

function tryRead<T>(read: () => T) {
  try { return read(); } catch { return null; }
}

function levels(raw: unknown, order: 1 | -1) {
  if (!Array.isArray(raw) || !raw.length) throw new Error("No depth");
  const levels: Level[] = raw.map(row => {
    const [price, size] = Array.isArray(row) ? row : [row.price, row.size];
    return { price: positive(price), size: positive(size) };
  });
  if (new Set(levels.map(l => l.price)).size !== levels.length) throw new Error("Duplicate price");
  return levels.sort((a, b) => (a.price - b.price) * order).slice(0, DEPTH);
}

function book(buy: unknown, sell: unknown, at: number) {
  const bids = levels(buy, -1), asks = levels(sell, 1);
  const bid = bids[0].price, ask = asks[0].price;
  if (bid >= ask) throw new Error("Crossed book");
  const depth = Math.min(bids.length, asks.length);
  // Only sum per-level sizes. Delta's separate depth field is cumulative.
  const total = (side: Level[]) => side.slice(0, depth).reduce((sum, l) => sum + l.size, 0);
  const bidSize = total(bids), askSize = total(asks);
  return { at, bids: bids.slice(0, depth), asks: asks.slice(0, depth), depth, bidSize, askSize,
    imbalance: (bidSize - askSize) / (bidSize + askSize), spreadBp: 20000 * (ask - bid) / (ask + bid) };
}

function position(at: number, mark: unknown, index: unknown, oi: unknown, change: unknown): Position {
  const contracts = number(oi);
  if (!Number.isSafeInteger(contracts) || contracts < 0) throw new Error("Invalid open interest");
  return { at, mark: positive(mark), index: tryRead(() => positive(index)), contracts,
    usd6h: tryRead(() => number(change)) };
}

function period(seconds: unknown) {
  return tryRead(() => positive(seconds) / 3600);
}

type Bucket = { at: number; buys: number; sells: number; count: number; largest: number; value: number };

// One bucket per second keeps the live window bounded without assuming unique trade timestamps.
function add(buckets: Map<number, Bucket>, trade: Print) {
  const at = Math.floor(trade.at / 1000) * 1000;
  const b = buckets.get(at) ?? { at, buys: 0, sells: 0, count: 0, largest: 0, value: 0 };
  if (trade.buy) b.buys += trade.size;
  else b.sells += trade.size;
  b.value += trade.size * trade.price;
  b.count++;
  b.largest = Math.max(b.largest, trade.size);
  buckets.set(at, b);
}

function summarize(buckets: Map<number, Bucket>) {
  const rows = [...buckets.values()].sort((a, b) => a.at - b.at);
  if (!rows.length) return null;
  const first = rows[0], last = rows[rows.length - 1];
  const price = (b: Bucket) => b.value / (b.buys + b.sells);
  let buys = 0, sells = 0, count = 0, largest = 0;
  for (const b of rows) {
    buys += b.buys;
    sells += b.sells;
    count += b.count;
    largest = Math.max(largest, b.largest);
  }
  return { first: first.at, at: last.at, count, buys, sells, largest, delta: buys - sells,
    imbalance: (buys - sells) / (buys + sells),
    moveBp: first === last ? null : 10000 * (price(last) / price(first) - 1) };
}

export type FlowSnapshot = {
  symbol: string;
  asOf: number;
  tape: ReturnType<typeof summarize>;
  depth: ReturnType<typeof book> | null;
  position: Position | null;
  funding: Funding | null;
  oiUsd: number | null;
};

export async function readFlow(symbol: string, read: typeof deltaDetail, clock = Date.now): Promise<FlowSnapshot> {
  const [trades, orderbook, ticker, product] = await Promise.all(
    (["trades", "l2orderbook", "tickers", "products"] as const).map(k => read(k, symbol).catch(() => null)));
  const now = clock();
  const tape = tryRead(() => {
    if (!Array.isArray(trades)) throw new Error("No trades");
    const buckets = new Map<number, Bucket>();
    for (const row of trades) {
      const buy = row.buyer_role === "taker" && row.seller_role === "maker";
      const sell = row.seller_role === "taker" && row.buyer_role === "maker";
      if (row.symbol !== symbol || (!buy && !sell)) throw new Error("Unknown taker");
      const at = timestamp(row.timestamp, now);
      if (at <= now - WINDOW) continue;
      add(buckets, { at, price: positive(row.price), size: positive(row.size), buy });
    }
    return summarize(buckets);
  });
  const depth = tryRead(() => {
    const b = record(orderbook);
    if (b.symbol !== symbol) throw new Error("Wrong book");
    return book(b.buy, b.sell, timestamp(b.last_updated_at, now));
  });
  const t = tryRead(() => record(ticker));
  const valid = t?.symbol === symbol && t.contract_type === "perpetual_futures" && t.product_trading_status === "operational";
  const hours = tryRead(() => {
    const p = record(product);
    return p.symbol === symbol && p.contract_type === "perpetual_futures"
      ? period(record(p.product_specs).rate_exchange_interval) : null;
  });
  const oiUsd = valid ? tryRead(() => {
    const usd = number(t.oi_value_usd);
    return usd >= 0 ? usd : null;
  }) : null;
  return { symbol, asOf: now, tape, depth, oiUsd,
    position: valid ? tryRead(() => position(timestamp(t.timestamp, now), t.mark_price,
      t.spot_price, t.oi_contracts, t.oi_change_usd_6h)) : null,
    funding: valid ? tryRead(() => ({ at: timestamp(t.timestamp, now), percent: number(t.funding_rate), hours })) : null };
}

export const PUBLIC_SOCKET = "wss://public-socket.india.delta.exchange";
export function subscription(symbol: string) {
  return JSON.stringify({ type: "subscribe", payload: {
    channels: ["trades", "ob_l2", "ticker", "funding_rate"].map(name => ({ name, symbols: [symbol] })),
  } });
}

function latest<T extends { at: number }>(a: T | null, b: T | null) {
  return a && (!b || a.at > b.at) ? a : b;
}

// Keep a window of exchange timestamps plus the point just before the cutoff.
function history<T extends { at: number }>() {
  const samples: T[] = [];
  return {
    push(value: T) {
      if (value.at <= (samples.at(-1)?.at ?? 0)) return false;
      samples.push(value);
      while (samples.length > 2 && samples[1].at <= value.at - WINDOW) samples.shift();
      return true;
    },
    pair() {
      const first = samples[0], last = samples.at(-1) ?? null;
      const span = last ? last.at - first.at : 0;
      return { last, first: span >= 10000 && span <= 75000 ? first : null, seconds: Math.round(span / 1000) };
    },
  };
}

// Each connection gets its own session. REST fills are never added to cumulative volume delta.
export function flowSession(symbol: string) {
  const buckets = new Map<number, Bucket>();
  const positions = history<Position>();
  const books = history<ReturnType<typeof book>>();
  let funding: Funding | null = null;
  let cvd = 0, prints = 0, rejected = 0;
  let lastReject = 0;
  let since: number | null = null;

  function accept(message: unknown, now: number) {
    const m = record(message);
    if (m.sy !== symbol) return false;
    if (m.type === "trades") {
      const at = timestamp(m.t, now);
      if (at <= now - WINDOW || (m.r !== "t" && m.r !== "m")) throw new Error("Unusable print");
      const trade = { at, price: positive(m.p), size: positive(m.s), buy: m.r === "t" };
      add(buckets, trade);
      since ??= at;
      cvd += trade.buy ? trade.size : -trade.size;
      prints++;
    } else if (m.type === "ob_l2") {
      const at = timestamp(m.ts, now);
      return books.push(book(m.b, m.a, at));
    } else if (m.type === "ticker") {
      const at = timestamp(m.ts, now);
      const row = Array.isArray(m.d) && m.d.find(r => r.s === symbol);
      if (!row) return false;
      return positions.push(position(at, row.m, m.sp, row.oi[0], row.oi[1]));
    } else if (m.type === "funding_rate") {
      const at = timestamp(m.ts, now);
      if (funding && at <= funding.at) return false;
      funding = { at, percent: number(m.fr), hours: period(m.fi) };
    } else return false;
    return true;
  }

  return {
    ingest(message: unknown, now = Date.now()) {
      try { return accept(message, now); }
      catch { rejected++; lastReject = now; return false; }
    },
    view(snapshot: FlowSnapshot | null, now: number) {
      if (snapshot?.symbol !== symbol) snapshot = null;
      for (const t of buckets.keys()) if (t <= now - WINDOW) buckets.delete(t);
      const live = summarize(buckets);
      const rest = snapshot?.tape;
      const fallback = rest && now - rest.at < WINDOW ? rest : null;
      const useLive = !!live && (!fallback || live.at >= fallback.at || now - live.at < 15000);
      if (snapshot?.position) positions.push(snapshot.position);
      if (snapshot?.depth) books.push(snapshot.depth);
      const { last: current, first: previous, seconds } = positions.pair();
      const trend = current && previous ? {
        seconds, contracts: current.contracts - previous.contracts,
        markBp: 10000 * (current.mark / previous.mark - 1),
        indexBp: current.index && previous.index ? 10000 * (current.index / previous.index - 1) : null,
      } : null;
      const { last: depth, first: prior, seconds: elapsed } = books.pair();
      const liquidity = depth && prior && depth.depth === prior.depth ? {
        seconds: elapsed, spreadBp: depth.spreadBp - prior.spreadBp,
        bidPct: 100 * (depth.bidSize / prior.bidSize - 1), askPct: 100 * (depth.askSize / prior.askSize - 1),
      } : null;
      return { symbol, now, depth, liquidity, recentReject: lastReject > 0 && now - lastReject < WINDOW,
        funding: latest(funding, snapshot?.funding ?? null), position: current, trend,
        valuation: snapshot?.position && snapshot.oiUsd !== null
          ? { at: snapshot.position.at, usd: snapshot.oiUsd } : null,
        tape: useLive ? live : fallback, live: useLive, since, prints, cvd, rejected };
    },
  };
}

export type FlowView = ReturnType<ReturnType<typeof flowSession>["view"]>;
