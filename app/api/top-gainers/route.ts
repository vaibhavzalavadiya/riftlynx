import { supabaseAdmin } from "@/lib/supabase";

export const dynamic = "force-dynamic";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface GainerStock {
  symbol: string;
  name: string;
  last_price: number;
  prev_close: number;
  change_pct: number;
  volume: number;
  high: number | null;
  low: number | null;
  open: number | null;
  event_type: string;
  published_at: string;
  related_news: {
    headline: string;
    body: string | null;
    url: string | null;
    source: string;
    feed_name: string | null;
    published_at: string;
    sentiment_score: number | null;
  }[];
}

// ---------------------------------------------------------------------------
// Stock name keywords for matching news to stocks
// ---------------------------------------------------------------------------

const STOCK_KEYWORDS: Record<string, string[]> = {
  Reliance: ["reliance", "ril", "jio", "mukesh ambani"],
  TCS: ["tcs", "tata consultancy", "tata consulting"],
  Infosys: ["infosys", "infy", "narayana murthy", "salil parekh"],
  "HDFC Bank": ["hdfc bank", "hdfc", "sashidhar jagdishan"],
  "ICICI Bank": ["icici bank", "icici"],
  ITC: ["itc limited", "itc "],
  "Bharti Airtel": ["bharti airtel", "airtel", "sunil mittal"],
  SBI: ["sbi", "state bank of india", "state bank"],
  "Sun Pharma": ["sun pharma", "sun pharmaceutical"],
  HUL: ["hul", "hindustan unilever", "unilever india"],
  "Maruti Suzuki": ["maruti suzuki", "maruti", "suzuki india"],
  "L&T": ["larsen", "l&t", "larsen & toubro", "larsen and toubro"],
  "Kotak Mahindra": ["kotak mahindra", "kotak bank"],
  Wipro: ["wipro"],
  "Axis Bank": ["axis bank"],
  // Indices
  "Nifty 50": ["nifty", "nifty 50", "nifty50"],
  "Bank Nifty": ["bank nifty", "banknifty"],
  Sensex: ["sensex", "bse sensex"],
};

// ---------------------------------------------------------------------------
// Handler
// ---------------------------------------------------------------------------

export async function GET() {
  const start = Date.now();

  try {
    // Fetch the latest 500 equity price events (price_move, big_mover, baseline) regardless of date
    const { data: priceEvents, error: priceError } = await supabaseAdmin
      .from("raw_events")
      .select(`
        id, headline, body, meta, published_at,
        enriched_events (sentiment_score, summary, tickers)
      `)
      .eq("category", "equities_india")
      .eq("source", "upstox")
      .order("published_at", { ascending: false })
      .limit(500);

    if (priceError) {
      console.error("[top-gainers] Price events error:", priceError.message);
    }

    // Fetch the latest 500 equity news for matching
    const { data: newsEvents, error: newsError } = await supabaseAdmin
      .from("raw_events")
      .select(`
        id, headline, body, url, source, meta, published_at,
        enriched_events (sentiment_score, summary)
      `)
      .in("category", ["equities_india", "equities"])
      .order("published_at", { ascending: false })
      .limit(500);

    if (newsError) {
      console.error("[top-gainers] News events error:", newsError.message);
    }

    // 4. Build gainer stocks from price events
    const stockMap = new Map<string, GainerStock>();

    for (const evt of priceEvents || []) {
      const meta = evt.meta as Record<string, unknown>;
      const eventType = meta?.event_type as string;
      if (!eventType || !["price_move", "big_mover", "baseline"].includes(eventType)) continue;

      const symbol = (meta?.symbol as string) || "";
      const changePct = meta?.change_pct as number;
      if (changePct === undefined || changePct === null) continue;

      // Only include gainers (positive change)
      if (changePct <= 0) continue;

      const name = symbol;
      const existing = stockMap.get(name);

      // Keep the entry with the highest change_pct
      if (existing && existing.change_pct >= changePct) continue;

      const ohlc = meta?.ohlc as Record<string, number> | undefined;

      stockMap.set(name, {
        symbol,
        name,
        last_price: meta?.last_price as number || 0,
        prev_close: meta?.prev_close as number || 0,
        change_pct: changePct,
        volume: meta?.volume as number || 0,
        high: ohlc?.high || null,
        low: ohlc?.low || null,
        open: ohlc?.open || null,
        event_type: eventType,
        published_at: evt.published_at,
        related_news: [],
      });
    }

    // 5. Sort by change_pct descending and take top 10
    const topGainers = Array.from(stockMap.values())
      .sort((a, b) => b.change_pct - a.change_pct)
      .slice(0, 10);

    // 6. Match news to each gainer
    const allNews = newsEvents || [];

    for (const gainer of topGainers) {
      const keywords = STOCK_KEYWORDS[gainer.name] || [gainer.name.toLowerCase()];

      const matched = allNews.filter((n) => {
        const headline = (n.headline || "").toLowerCase();
        const body = (n.body || "").toLowerCase();
        const text = `${headline} ${body}`;
        return keywords.some((kw) => text.includes(kw));
      });

      gainer.related_news = matched.slice(0, 5).map((n) => {
        const meta = n.meta as Record<string, unknown>;
        const enrichment = Array.isArray(n.enriched_events) ? n.enriched_events[0] : null;
        return {
          headline: n.headline,
          body: n.body,
          url: n.url,
          source: n.source,
          feed_name: (meta?.feed_name as string) || null,
          published_at: n.published_at,
          sentiment_score: enrichment?.sentiment_score ?? null,
        };
      });
    }

    return Response.json({
      ok: true,
      date: new Date().toISOString().slice(0, 10),
      gainers_count: topGainers.length,
      gainers: topGainers,
      elapsed_ms: Date.now() - start,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[top-gainers] Error:", msg);
    return Response.json(
      { ok: false, error: msg, elapsed_ms: Date.now() - start },
      { status: 500 }
    );
  }
}
