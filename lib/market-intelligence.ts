import type { Candle } from "./delta";
import type { FlowSnapshot } from "./market-flow";

export const instruments = {
  BTCUSD: { name: "Bitcoin", keywords: ["bitcoin", "btc"] },
  XAUTUSD: { name: "Gold · Tether Gold", keywords: ["gold", "xaut", "xau"] },
  OILUSD: { name: "Crude oil · US oil fund token", keywords: ["oil", "crude", "brent", "wti", "opec"] },
};
export type SymbolKey = keyof typeof instruments;
export function supported(value: unknown): value is SymbolKey {
  return typeof value === "string" && Object.hasOwn(instruments, value);
}
export const intervals = { "15m": 900, "1h": 3600, "4h": 14400 };
export type Interval = keyof typeof intervals;
export function trend(bars: Map<number, Candle>, interval: Interval, now: number) {
  const step = intervals[interval];
  const end = Math.floor(now / step) * step;
  const series = Array.from({length: 5}, (_, i) => bars.get(end - (5 - i) * step));
  if (series.some(b => !b?.is_closed || b.resolution !== interval || !b.volume)) return null;
  const last = series[4]!;
  const prior = series.slice(0,4).map(b => b!);
  const mean = prior.reduce((a, b) => a + b.volume, 0) / 4;
  const pct = 100 * (last.close / prior[0].close - 1);
  return { interval, end, close: last.close, changePct: +pct.toFixed(3),
    volumeVsPrior4: +(last.volume / mean).toFixed(2),
    high: Math.max(...prior.map(b => b.high), last.high),
    low: Math.min(...prior.map(b => b.low), last.low) };
}
export function direction(series: ReturnType<typeof trend>[]) {
  const moves = series.map(t => t?.changePct ?? 0);
  if (series.length !== 3 || series.some(t => !t)) return "Incomplete";
  if (moves.every(m => m > 0)) return "Up across timeframes";
  if (moves.every(m => m < 0)) return "Down across timeframes";
  return "Mixed or flat";
}
export function freshFlow(f: FlowSnapshot, now: number) {
  const fresh = (at: number) => at <= now + 5000 && now - at <= 90000;
  if (!f.position || !fresh(f.position.at)) return null;
  const t = f.tape, d = f.depth;
  return { position: f.position, funding: f.funding && fresh(f.funding.at) ? f.funding : null,
    trades: t && fresh(t.at) && fresh(t.first) ? { first:t.first, at:t.at, count:t.count,
      buyPct:+(100*t.buys/(t.buys+t.sells)).toFixed(1), netContracts:t.delta, moveBp:t.moveBp } : null,
    depth: d && fresh(d.at) ? {at:d.at, levels:d.depth, imbalancePct:+(100*d.imbalance).toFixed(1), spreadBp:d.spreadBp} : null };
}
export type Story = {headline:string; source:string; published_at:string; url:string|null};
export function headlines(rows: Story[], symbol: SymbolKey, now: number) {
  const relevant = new RegExp("\\b(" + instruments[symbol].keywords.join("|") + ")\\b", "i");
  const seen = new Set<string>();
  return rows.filter(row => {
    const age = now - Date.parse(row.published_at);
    const key = row.headline.trim().toLowerCase();
    if (!(age >= 0 && age <= 86400000) || !relevant.test(key) || seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0,5).map(row => ({ ...row, headline:row.headline.slice(0,190),
    url: row.url?.startsWith("https://") ? row.url : null }));
}
// A transparent momentum scenario, not a probability or a trade instruction.
export function outlook(trends: ReturnType<typeof trend>[], buyPct?: number) {
  const short = trends.find(t => t?.interval === "15m");
  const hour = trends.find(t => t?.interval === "1h");
  const long = trends.find(t => t?.interval === "4h");
  if (!short || !hour || !long || !(short.high > short.low)) return null;
  const moves = [short.changePct, hour.changePct, long.changePct];
  const up = moves.every(x => x > 0);
  const down = moves.every(x => x < 0);
  const side = up && buyPct != null && buyPct > 50 ? "Upside lean"
    : down && buyPct != null && buyPct < 50 ? "Downside lean" : "No clear side";
  const reason = buyPct == null ? "Fresh taker flow is unavailable."
    : !(up || down) ? "The three timeframes are mixed or flat."
    : side === "No clear side" ? "Taker flow does not confirm the trend."
    : "All three timeframes and recent taker flow agree.";
  return { side, reason, upper:short.high, lower:short.low, window:"Next four 15m closes",
    until:(short.end + 3600) * 1000 };
}

export type Brief = {
  outlook: ReturnType<typeof outlook>;
  symbol: SymbolKey; asOf: number; trends: ReturnType<typeof trend>[];
  direction: string; flow: NonNullable<ReturnType<typeof freshFlow>>;
  news: Story[]; newsAvailable:boolean; explanation:string; aiError?:string; cost:number|null; tokens:number|null;
};
