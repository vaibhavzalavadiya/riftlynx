const DELTA_BASE =
  (typeof window === "undefined" && process.env.DELTA_BASE_URL) || "https://api.india.delta.exchange";
export const indiaStreamEnabled = DELTA_BASE.replace(/\/$/, "") === "https://api.india.delta.exchange";

/** Major crypto perpetuals to track */
export const TRACKED_SYMBOLS = [
  "BTCUSD",
  "ETHUSD",
  "SOLUSD",
  "XRPUSD",
  "DOGEUSD",
  "SUIUSD",
  "ADAUSD",
  "LINKUSD",
  "AVAXUSD",
  "DOTUSD",
];


type ListPath = "/v2/tickers" | "/v2/history/candles" | "/v2/products";
type Detail = "tickers" | "products" | "l2orderbook" | "trades";

async function publicRequest(path: ListPath | `/v2/${Detail}/${string}`,
  params: Record<string, string>, request: typeof fetch) {
  const url = new URL(path, DELTA_BASE);
  url.search = new URLSearchParams(params).toString();
  for (let attempt = 0; ; attempt++) {
    let retryable = true;
    try {
      const res = await request(url, {
        cache: "no-store", signal: AbortSignal.timeout(8000),
        headers: typeof window === "undefined" ? { Accept: "application/json", "User-Agent": "Riftlynx/1.0 (public market data)" } : {},
      });
      if (!res.ok) {
        retryable = res.status === 429 || res.status >= 500;
        throw new Error(`Delta HTTP ${res.status}`);
      }
      const body = await res.json();
      if (!body?.success || !body.result) throw new Error("Invalid Delta response");
      return body;
    } catch (err) {
      if (!retryable || attempt >= 2) throw err;
      await new Promise(resolve => setTimeout(resolve, 500 * 2 ** attempt));
    }
  }
}

async function deltaPage<T>(path: ListPath, params: Record<string, string>, request: typeof fetch) {
  const body = await publicRequest(path, params, request);
  if (!Array.isArray(body.result)) throw new Error("Invalid Delta list");
  return { rows: body.result as T[], after: body.meta?.after as string | undefined };
}

export async function deltaDetail(kind: Detail, symbol: string, request = fetch): Promise<unknown> {
  if (!/^[A-Z0-9]{1,24}USD$/.test(symbol)) throw new Error("Invalid Delta symbol");
  const body = await publicRequest(`/v2/${kind}/${symbol}`, kind === "l2orderbook" ? { depth: "10" } : {}, request);
  return body.result;
}

// Delta quotes funding in percentage points per settlement interval.
export function fundingLabel(rate: number | null) {
  return rate == null || !Number.isFinite(rate) ? "N/A" : rate.toFixed(5) + "%";
}

export async function deltaPublic<T>(path: "/v2/tickers" | "/v2/history/candles",
  params: Record<string, string> = {}, request = fetch) {
  return (await deltaPage<T>(path, params, request)).rows;
}

const seconds = { "15m": 900, "1h": 3600, "4h": 14400 };
type Resolution = keyof typeof seconds;
type Series = { symbol: string; resolution: Resolution };
export type Candle = Series & {
  open_time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  is_closed: boolean;
  observed_at: string;
};

export interface CandleStore {
  closed(series: Series, start: number, end: number): Promise<number[]>;
  save(rows: Candle[]): Promise<void>;
}

function numeric(value: unknown) {
  if (typeof value === "string" && value.trim()) value = Number(value);
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error("Invalid candle number");
  return value;
}

export async function syncSeries(store: CandleStore, series: Series, now: number, request = fetch, launch = 0) {
  const step = seconds[series.resolution];
  const current = Math.floor(now / step) * step;
  // Seven days fit in one Delta response and one default Supabase read (max 672 closed).
  const start = Math.max(current - WEEK, Math.floor(launch / step) * step);
  const closed = new Set(await store.closed(series, start, current));
  let first = start;
  while (first < current - step && closed.has(first)) first += step;
  // Refresh the previous bar even if already closed, to catch late revisions.
  const rows = await fetchBars(series, first, now, now, request);
  for (const t of rows.keys()) if (t < current) closed.add(t);
  if (!rows.size) throw new Error("No candles in requested range");
  await store.save([...rows.values()]);
  let gaps = 0;
  for (let t = start; t < current; t += step) if (!closed.has(t)) gaps++;
  return { ...series, written: rows.size, gaps, forming: rows.has(current) };
}

export async function fetchBars(series: Series, first: number, end: number, now: number, request: typeof fetch) {
  const step = seconds[series.resolution];
  const current = Math.floor(now / step) * step;
  const bars = await deltaPublic<Record<string, unknown>>("/v2/history/candles", {
    ...series, start: String(first), end: String(end),
  }, request);
  const rows = new Map<number, Candle>();
  for (const bar of bars) {
    const time = numeric(bar.time);
    if (!Number.isSafeInteger(time) || time % step || time > current) throw new Error("Invalid Delta timestamp");
    if (time < first || time > end) continue;
    const open = numeric(bar.open), high = numeric(bar.high), low = numeric(bar.low);
    const close = numeric(bar.close), volume = numeric(bar.volume);
    if (low <= 0 || low > Math.min(open, close) || high < Math.max(open, close) || volume < 0) {
      throw new Error("Invalid OHLCV range");
    }
    rows.set(time, {
      ...series, open_time: time, open, high, low, close, volume,
      is_closed: time < current, observed_at: new Date(now * 1000).toISOString(),
    });

  }
  return rows;
}

const WEEK = 7 * 86400;
const COMMODITIES = ["XAUTUSD", "SILVERUSD", "OILUSD"];
export type Ticker = {
  symbol: string; contract_type: string; top_tag: string; product_trading_status: string;
  turnover_usd: unknown; mark_price: unknown; volume: unknown; mark_change_24h: unknown;
};
type Product = { symbol: string; launch_time: string; state: string; contract_type: string };

function metric(value: unknown) {
  if (typeof value !== "number" && !(typeof value === "string" && value.trim())) return null;
  return Number.isFinite(Number(value)) ? Number(value) : null;
}

export function rankCrypto(tickers: Ticker[], previous: string[], now: number) {
  const crypto = tickers.filter(t => t.contract_type === "perpetual_futures" &&
    t.top_tag === "crypto" && t.product_trading_status === "operational" &&
    !COMMODITIES.includes(t.symbol));
  const ranked = crypto.filter(t => !TRACKED_SYMBOLS.includes(t.symbol) && Number(metric(t.turnover_usd)) > 0)
    .sort((a,b) => Number(b.turnover_usd) - Number(a.turnover_usd) || a.symbol.localeCompare(b.symbol))
    .map(t => t.symbol);
  const held = ranked.slice(0, 10).filter(symbol => previous.includes(symbol));
  const promoted = new Set([...new Set([...held, ...ranked])].slice(0, 5));
  return crypto.map(t => ({
    symbol: t.symbol, observed_at: new Date(now * 1000).toISOString(),
    mark_price: metric(t.mark_price), turnover_usd: metric(t.turnover_usd),
    volume: metric(t.volume), change_24h: metric(t.mark_change_24h),
    tier: TRACKED_SYMBOLS.includes(t.symbol) ? "core" : promoted.has(t.symbol) ? "promoted" : "light",
  }));
}

type Page = Series & { page_start: number; gaps: number; checked_at: string };
export interface ResearchStore extends CandleStore {
  previous(since: string): Promise<string[]>;
  monitor(rows: ReturnType<typeof rankCrypto>): Promise<void>;
  pages(symbols: string[], start: number): Promise<Page[]>;
  checkpoint(page: Page): Promise<void>;
}

async function launches(request: typeof fetch) {
  const products = new Map<string, number>();
  const params: Record<string, string> = { contract_types: "perpetual_futures", states: "live", page_size: "500" };
  const cursors = new Set<string>();
  for (;;) {
    const { rows, after } = await deltaPage<Product>("/v2/products", params, request);
    for (const p of rows) {
      const launch = Date.parse(p.launch_time) / 1000;
      if (p.state === "live" && p.contract_type === "perpetual_futures" && Number.isFinite(launch))
        products.set(p.symbol, launch);
    }
    if (!after) return products;
    if (cursors.has(after)) throw new Error("Repeated Delta products cursor");
    cursors.add(after);
    params.after = after;
  }
}

async function backfill(store: ResearchStore, series: Series[], products: Map<string, number>,
  now: number, request: typeof fetch) {
  // Fixed UTC weeks survive restarts. The rolling live window covers this partial week.
  const oldest = Math.floor((now - 90 * 86400) / WEEK) * WEEK;
  const saved = await store.pages([...new Set(series.map(s => s.symbol))], oldest);
  const key = (s: Series, start: number) => [s.symbol, s.resolution, start].join("/");
  const pages = new Map(saved.map(p => [key(p, p.page_start), p]));
  const queue = [];
  let deferred = 0;
  for (let start = Math.floor(now / WEEK) * WEEK - WEEK; start >= oldest; start -= WEEK) {
    for (const s of series) {
      const launch = products.get(s.symbol);
      if (launch === undefined || launch >= start + WEEK) continue;
      const page = pages.get(key(s, start));
      if (page?.gaps === 0) continue;
      if (page && Date.parse(page.checked_at) > (now - 21600) * 1000) {
        deferred++;
        continue;
      }
      queue.push({ s, start, launch });
    }
  }
  let written = 0;
  let completed = 0;
  const errors: string[] = [];
  for (const { s, start, launch } of queue.slice(0, 8)) {
    const step = seconds[s.resolution];
    const first = Math.max(start, Math.floor(launch / step) * step);
    const end = start + WEEK;
    let gaps = (end - first) / step;
    try {
      const rows = await fetchBars(s, first, end - 1, now, request);
      if (rows.size) await store.save([...rows.values()]);
      written += rows.size;
      gaps -= rows.size;
    } catch (err) {
      errors.push(key(s, start) + ": " + String(err));
    }
    await store.checkpoint({ ...s, page_start: start, gaps, checked_at: new Date(now * 1000).toISOString() });
    if (!gaps) completed++;
  }
  return { written, completed, remaining: queue.length - completed + deferred, deferred,
    incomplete: deferred + Math.min(queue.length, 8) - completed, errors };
}

export async function collectDelta(store: ResearchStore, request = fetch, now = Math.floor(Date.now() / 1000)) {
  const [tickers, previous] = await Promise.all([
    deltaPublic<Ticker>("/v2/tickers", { contract_types: "perpetual_futures" }, request),
    store.previous(new Date((now - 1800) * 1000).toISOString()),
  ]);
  const snapshot = rankCrypto(tickers, previous, now);
  const promoted = snapshot.filter(t => t.tier === "promoted").map(t => t.symbol);
  const warnings: string[] = [];
  if (!snapshot.length) warnings.push("No operational crypto tickers");
  else await store.monitor(snapshot);
  const available = new Set(snapshot.map(t => t.symbol));
  for (const t of tickers) {
    if (COMMODITIES.includes(t.symbol) && t.contract_type === "perpetual_futures" &&
      t.product_trading_status === "operational") available.add(t.symbol);
  }
  const series: Series[] = [];
  const unavailable: string[] = [];
  for (const symbol of [...TRACKED_SYMBOLS, ...COMMODITIES, ...promoted]) {
    if (!available.has(symbol)) {
      unavailable.push(symbol);
      continue;
    }
    series.push({ symbol, resolution: COMMODITIES.includes(symbol) ? "1h" : "4h" },
      { symbol, resolution: "15m" });
  }
  let products = new Map<string, number>();
  try {
    products = await launches(request);
    for (const symbol of available) {
      if (!products.has(symbol)) warnings.push("Missing launch date: " + symbol);
    }
  } catch (err) {
    warnings.push(String(err));
  }
  const pending = [...series];
  const results: Awaited<ReturnType<typeof syncSeries>>[] = [];
  const errors: (Series & { error: string })[] = [];
  async function worker() {
    for (let s = pending.shift(); s; s = pending.shift()) {
      try {
        results.push(await syncSeries(store, s, now, request, products.get(s.symbol)));
      } catch (err) {
        errors.push({ ...s, error: String(err) });
      }
    }
  }
  await Promise.all([worker(), worker(), worker()]);
  const history = await backfill(store, series, products, now, request).catch(err => {
    warnings.push(String(err));
    return null;
  });
  return { ok: results.length > 0 && !errors.length && !unavailable.length && !warnings.length &&
    history !== null && !history.incomplete && results.every(r => !r.gaps && r.forming),
    monitored: snapshot.length, promoted, history, warnings, results, unavailable, errors };
}
