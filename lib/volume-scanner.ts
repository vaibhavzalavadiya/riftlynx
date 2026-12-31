import type { Candle } from "./delta";

const FOUR_HOURS = 14400;
const QUARTER = 900;
const BASELINE = 20;
const FOLLOW_UP = 4;
const THRESHOLD = 6;

type Status = "quiet" | "pending" | "confirmed" | "expired" | "incomplete";
export type Scan = {
  symbol: string;
  spike_open: number;
  volume: number;
  mean_volume: number;
  spike_high: number;
  spike_low: number;
  status: Status;
  direction: "up" | "down" | null;
  confirmation_close: number | null;
  confirmation_price: number | null;
  checked_at: string;
};

type Load = (series: { symbol: string; resolution: "4h" | "15m" },
  first: number, end: number, now: number, request: typeof fetch) => Promise<Map<number, Candle>>;

interface Store {
  recent(open: number): Promise<Scan[]>;
  save(rows: Scan[]): Promise<void>;
}

function closed(bars: Map<number, Candle>, time: number, symbol: string, resolution: "4h" | "15m") {
  const bar = bars.get(time);
  if (!bar?.is_closed || bar.symbol !== symbol || bar.resolution !== resolution || bar.open_time !== time)
    throw new Error("Missing closed " + resolution + " at " + time);
  return bar;
}

async function detect(symbol: string, open: number, now: number, load: Load): Promise<Scan> {
  // Request a leading day because Delta can omit the first bucket on sparse markets.
  const start = open - BASELINE * FOUR_HOURS;
  const bars = await load({ symbol, resolution: "4h" }, start - 86400, open + FOUR_HOURS - 1, now, fetch);
  let total = 0;
  for (let t = start; t < open; t += FOUR_HOURS) total += closed(bars, t, symbol, "4h").volume;
  const spike = closed(bars, open, symbol, "4h");
  const mean = total / BASELINE;
  return {
    symbol, spike_open: open, volume: spike.volume, mean_volume: mean,
    spike_high: spike.high, spike_low: spike.low,
    status: mean > 0 && spike.volume * BASELINE >= THRESHOLD * total ? "pending" : "quiet",
    direction: null, confirmation_close: null, confirmation_price: null,
    checked_at: new Date((open + FOUR_HOURS) * 1000).toISOString(),
  };
}

async function follow(scan: Scan, now: number, load: Load) {
  const start = scan.spike_open + FOUR_HOURS;
  const end = Math.min(start + FOLLOW_UP * QUARTER, Math.floor(now / QUARTER) * QUARTER);
  if (end <= start || Date.parse(scan.checked_at) >= end * 1000) return;
  const bars = await load({ symbol: scan.symbol, resolution: "15m" }, start - 86400, end - 1, now, fetch);
  for (let t = start; t < end; t += QUARTER) {
    const { close } = closed(bars, t, scan.symbol, "15m");
    if (close > scan.spike_high || close < scan.spike_low) {
      scan.status = "confirmed";
      scan.direction = close > scan.spike_high ? "up" : "down";
      scan.confirmation_close = t + QUARTER;
      scan.confirmation_price = close;
      break;
    }
  }
  if (scan.status === "pending" && end === start + FOLLOW_UP * QUARTER) scan.status = "expired";
  scan.checked_at = new Date(now * 1000).toISOString();
}

// The caller supplies the current operational crypto universe, including light coverage.
export async function scanVolume(symbols: string[], store: Store, load: Load,
  now = Math.floor(Date.now() / 1000)) {
  const open = Math.floor(now / FOUR_HOURS) * FOUR_HOURS - FOUR_HOURS;
  const prior = await store.recent(open);
  const active = new Set(symbols);
  const existing = new Set(prior.filter(s => s.spike_open === open).map(s => s.symbol));
  const pending = prior.filter(s => s.status === "pending");
  const stale = (s: Scan) => now >= s.spike_open + FOUR_HOURS + 86400;
  const jobs = [
    ...pending.filter(s => !stale(s) && active.has(s.symbol)).map(s => ({ ...s })),
    ...[...active].filter(symbol => !existing.has(symbol)),
  ];
  const errors: { symbol: string; error: string }[] = [];
  const changed: Scan[] = pending.filter(stale).map(s => ({
    ...s, status: "incomplete", checked_at: new Date(now * 1000).toISOString(),
  }));
  async function worker() {
    for (let job = jobs.shift(); job !== undefined; job = jobs.shift()) {
      try {
        const fresh = typeof job === "string";
        const row = typeof job === "string" ? await detect(job, open, now, load) : job;
        if (fresh) changed.push(row);
        if (row.status === "pending") {
          const before = row.checked_at;
          await follow(row, now, load);
          if (!fresh && before !== row.checked_at) changed.push(row);
        }
      } catch (err) {
        errors.push({ symbol: typeof job === "string" ? job : job.symbol, error: String(err) });
      }
    }
  }
  await Promise.all(Array.from({ length: 5 }, worker));
  if (changed.length) await store.save(changed);
  return { ok: active.size > 0 && !errors.length, universe: active.size, spike_open: open,
    evaluated: changed.length, events: changed.filter(s => s.status !== "quiet"), errors };
}
