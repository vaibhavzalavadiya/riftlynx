import type { Candle, fetchBars } from "./delta";

const COUNT = 96;
const seconds = { "15m": 900, "1h": 3600, "4h": 14400 };
type Resolution = keyof typeof seconds;
type Contract = {
  asset: string;
  name: string;
  spot?: { pair: string; key: string };
};

const contracts: Contract[] = [
  { asset: "BTC", name: "Bitcoin", spot: { pair: "XBTUSD", key: "XXBTZUSD" } },
  { asset: "ETH", name: "Ethereum", spot: { pair: "ETHUSD", key: "XETHZUSD" } },
  { asset: "SOL", name: "Solana", spot: { pair: "SOLUSD", key: "SOLUSD" } },
  { asset: "XAUT", name: "Tether Gold" },
  { asset: "SILVER", name: "Silver token" },
  { asset: "OIL", name: "US crude oil fund token" },
];

export const researchSymbols = contracts.map(({ asset }) => asset + "USD");

type Bar = Pick<Candle, "open" | "high" | "low" | "close" | "volume">;
type Point = { time: number; perp: Bar | null; cash: number | null; basis: number | null };

async function timed<T>(read: () => Promise<Map<number, T>>, end: number, step: number,
  traded: (bar: T) => boolean) {
  const start = Date.now();
  let bars = new Map<number, T>();
  let error = false;
  try {
    bars = await read();
  } catch {
    error = true;
  }
  const missing = COUNT - bars.size;
  // An exchange can carry a previous price forward in an empty bucket.
  // Track those buckets separately from missing responses and withhold the price.
  for (const [time, bar] of bars) if (!traded(bar)) bars.delete(time);
  const inactive = COUNT - missing - bars.size;
  const last = bars.size ? Math.max(...bars.keys()) + step : null;
  const health = { last, error, latency: Date.now() - start, missing, inactive, current: last === end };
  return { bars, health };
}

async function spot({ pair, key }: NonNullable<Contract["spot"]>, start: number, end: number,
  step: number, request: typeof fetch) {
  const params = new URLSearchParams({ pair, interval: String(step / 60), since: String(start - step) });
  const res = await request("https://api.kraken.com/0/public/OHLC?" + params, {
    cache: "no-store", signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error("Kraken HTTP " + res.status);
  const body = await res.json();
  const rows = body?.result?.[key];
  if (body?.error?.length || !Array.isArray(rows) || !rows.length) throw new Error("Invalid Kraken data");
  const bars = new Map<number, { close: number; trades: number }>();
  // Kraken always includes an uncommitted final interval, even when its clock lags.
  for (const row of rows.slice(0, -1)) {
    if (!Array.isArray(row) || row.length < 8) throw new Error("Invalid Kraken row");
    const [time, open, high, low, close] = row.slice(0, 5).map(n =>
      typeof n === "number" || typeof n === "string" ? Number(n) : NaN);
    if (!Number.isSafeInteger(time) || time % step) throw new Error("Invalid Kraken time");
    if (time < start || time >= end) continue;
    const trades = row[7];
    const duplicate = bars.get(time);
    if (!Number.isSafeInteger(trades) || trades < 0 ||
        ![open, high, low, close].every(n => Number.isFinite(n) && n > 0) ||
        high < Math.max(open, close) || low > Math.min(open, close) ||
        (duplicate && (duplicate.close !== close || duplicate.trades !== trades))) throw new Error("Invalid Kraken prices");
    bars.set(time, { close, trades });
  }
  return bars;
}

function basisScore(points: Point[]) {
  const latest = points[points.length - 1].basis;
  const prior = points.slice(0, -1).flatMap(p => p.basis === null ? [] : [p.basis]);
  if (latest === null || prior.length !== points.length - 1) return null;
  const mean = prior.reduce((sum, n) => sum + n, 0) / prior.length;
  const sd = Math.sqrt(prior.reduce((sum, n) => sum + (n - mean) ** 2, 0) / (prior.length - 1));
  return sd > 1e-8 ? (latest - mean) / sd : null;
}

function changes(points: Point[]) {
  const recent = points.slice(-5);
  const from = recent[0], to = recent[4];
  if (!from.perp || !to.perp || recent.some(p => !p.perp)) return null;
  const perp = 100 * (to.perp.close / from.perp.close - 1);
  if (from.basis === null || to.basis === null || !from.cash || !to.cash || recent.some(p => p.basis === null))
    return { perp, spot: null, change: null };
  return { perp, spot: 100 * (to.cash / from.cash - 1), change: to.basis - from.basis };
}

// Pearson correlation of matched log returns. Never bridge a missing interval.
function returns(points: Point[]) {
  const prices = points.flatMap(p => p.perp ? [p.perp.close] : []);
  if (prices.length !== points.length) return null;
  const moves = prices.slice(1).map((price, i) => Math.log(price / prices[i]));
  const mean = moves.reduce((sum, n) => sum + n, 0) / moves.length;
  const centered = moves.map(n => n - mean);
  const norm = Math.hypot(...centered);
  return norm > 1e-12 ? centered.map(n => n / norm) : null;
}

export async function researchMarkets(load: typeof fetchBars, request = fetch,
  now = Math.floor(Date.now() / 1000), resolution: Resolution = "15m", includeSpot = true) {
  const step = seconds[resolution];
  const end = Math.floor(now / step) * step;
  const start = end - COUNT * step;
  const markets = await Promise.all(contracts.map(async ({ asset, name, spot: pair }) => {
    const symbol = asset + "USD";
    const [delta, kraken] = await Promise.all([
      timed(async () => {
        // A leading day lets Delta fill the first bucket for infrequently traded contracts.
        const all = await load({ symbol, resolution }, start - 86400, end - 1, now, request);
        const bars = new Map<number, Bar>();
        for (const [t, bar] of all) {
          if (bar.is_closed && bar.open_time === t && t >= start && t < end && t % step === 0 &&
              bar.symbol === symbol && bar.resolution === resolution) {
            const { open, high, low, close, volume } = bar;
            bars.set(t, { open, high, low, close, volume });
          }
        }
        return bars;
      }, end, step, bar => bar.volume > 0),
      pair && includeSpot ? timed(() => spot(pair, start, end, step, request), end, step, bar => bar.trades > 0) : null,
    ]);
    const points = Array.from({ length: COUNT }, (_, i) => {
      const time = start + i * step;
      const perp = delta.bars.get(time) ?? null;
      const cash = kraken?.bars.get(time)?.close ?? null;
      return { time, perp, cash, basis: perp && cash ? 10000 * (perp.close / cash - 1) : null };
    });
    const day = points.slice(-86400 / step);
    const first = day[0].perp, last = day[day.length - 1].perp;
    const daily = first && last && day.every(p => p.perp) ? 100 * (last.close / first.open - 1) : null;
    return { asset, name, symbol, points, daily, move: changes(points), z: basisScore(points),
      delta: delta.health, kraken: kraken?.health ?? null };
  }));
  const series = markets.map(m => returns(m.points));
  const correlations = series.map(a => series.map(b => {
    if (!a || !b) return null;
    const r = a.reduce((sum, value, i) => sum + value * b[i], 0);
    return Math.min(1, Math.max(-1, r));
  }));
  return { end, step, resolution, markets, correlations };
}

export type Research = Awaited<ReturnType<typeof researchMarkets>>;
export type Market = Research["markets"][number];
