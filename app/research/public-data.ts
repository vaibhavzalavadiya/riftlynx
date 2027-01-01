import { deltaPublic, fetchBars, rankCrypto, TRACKED_SYMBOLS, type Ticker } from "@/lib/delta";
import { scanVolume, type Scan } from "@/lib/volume-scanner";

// Public REST reads only. Never forward an application cookie or exchange key.
export const publicFetch: typeof fetch = (input, options) =>
  fetch(input, { ...options, credentials: "omit", redirect: "error" });

export async function browserUniverse() {
  const rows = await deltaPublic<Ticker>("/v2/tickers", { contract_types: "perpetual_futures" }, publicFetch);
  const asOf = Math.floor(Date.now() / 1000);
  const markets = rankCrypto(rows, [], asOf).sort((a,b) => (b.turnover_usd ?? 0) - (a.turnover_usd ?? 0));
  if (!markets.length) throw new Error("No operational markets");
  return { markets, asOf };
}

export async function browserPreview() {
  const rows: Scan[] = [];
  const report = await scanVolume(TRACKED_SYMBOLS, {
    recent: async () => [],
    save: async scans => { rows.push(...scans); },
  }, (s, first, end, now) => fetchBars(s, first, end, now, publicFetch));
  if (!rows.length) throw new Error("Preview unavailable");
  return { rows, source: "preview", errors: report.errors.map(e => e.symbol) };
}
