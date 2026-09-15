import { supabaseAdmin } from "@/lib/supabase";

export const dynamic = "force-dynamic";

// Priority order for the ticker strip — most important first
const TICKER_PRIORITY = [
  "GOLD", "BTC", "SPX", "NIFTY", "DXY", "VIX", "USDINR",
  "EURUSD", "WTI", "BRENT", "US10Y", "NASDAQ", "DJIA",
  "SILVER", "ETH", "US2Y", "FEDFUNDS", "CPI", "GBPUSD", "USDJPY",
  "UNEMP", "RBI_REPO", "INDIA_CPI", "SOL", "NG",
];

export async function GET() {
  try {
    // Fetch the latest snapshot for each indicator from macro_snapshots
    const { data: snapshots, error: snapErr } = await supabaseAdmin
      .from("macro_snapshots")
      .select("*")
      .order("updated_at", { ascending: false });

    if (snapErr) {
      return Response.json({ error: snapErr.message }, { status: 500 });
    }

    if (!snapshots || snapshots.length === 0) {
      // Fallback: construct tickers from recent raw_events baselines/price data
      const { data: fallbackEvents } = await supabaseAdmin
        .from("raw_events")
        .select("headline, meta, category, published_at")
        .in("source", ["gold_api", "fred_api"])
        .order("published_at", { ascending: false })
        .limit(30);

      const tickerMap = new Map<string, { ticker: string; name: string; value: number; changePct: number; unit: string; category: string }>();

      if (fallbackEvents) {
        for (const evt of fallbackEvents) {
          const meta = (evt.meta || {}) as Record<string, unknown>;
          const ticker = (meta.ticker as string) || "";
          if (!ticker || tickerMap.has(ticker)) continue;

          tickerMap.set(ticker, {
            ticker,
            name: (meta.instrument_name as string) || ticker,
            value: (meta.value as number) || (meta.price as number) || (meta.price_usd as number) || 0,
            changePct: (meta.change_pct as number) || 0,
            unit: (meta.unit as string) || "USD",
            category: evt.category,
          });
        }
      }

      const tickers = Array.from(tickerMap.values()).sort((a, b) => {
        const ia = TICKER_PRIORITY.indexOf(a.ticker);
        const ib = TICKER_PRIORITY.indexOf(b.ticker);
        return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib);
      });

      return Response.json({ tickers, source: "raw_events_fallback" });
    }

    // De-duplicate: keep only the latest entry per indicator
    const latestMap = new Map<string, (typeof snapshots)[0]>();
    for (const snap of snapshots) {
      if (!latestMap.has(snap.indicator)) {
        latestMap.set(snap.indicator, snap);
      }
    }

    const tickers = Array.from(latestMap.values())
      .map((snap) => {
        const s = snap as Record<string, unknown>;
        return {
          ticker: s.indicator as string,
          name: (s.name as string) || (s.indicator as string),
          value: (s.value as number) ?? 0,
          changePct: (s.change_pct as number) ?? 0,
          unit: (s.unit as string) ?? "",
          category: (s.category as string) ?? "",
        };
      })
      .sort((a, b) => {
        const ia = TICKER_PRIORITY.indexOf(a.ticker);
        const ib = TICKER_PRIORITY.indexOf(b.ticker);
        return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib);
      });

    return Response.json({ tickers, source: "macro_snapshots" });
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}
