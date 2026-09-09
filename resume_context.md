# Hand-off Context for New Chat

**Instructions for the User:**
1. Start a new chat in the `nexovue` project.
2. Drag and drop this file (or copy-paste its contents) into the new chat and say: "Read this context and implement the Upstox Equities integration exactly as planned."

---

## What we are building
We are adding an **Indian Equities** data stream to the Nexovue dashboard using the Upstox API. 
The credentials (`UPSTOX_API_KEY`, `UPSTOX_API_SECRET`, `UPSTOX_ACCESS_TOKEN`) are already present in `.env.local`.

## The Implementation Plan

### 1. Create `app/api/ingest/equities/route.ts`
This endpoint will be responsible for:
- Fetching market quotes for NIFTY 50, SENSEX, BANK NIFTY, and the top 15 Indian stocks via `https://api.upstox.com/v2/market-quote/quotes`.
- Fetching news articles for the equity instruments via `https://api.upstox.com/v2/news`.
- Processing and generating `raw_events` for price moves (>1%), big movers (>3%), baseline snapshots, and news articles (category: `"equities_india"`).
- Upserting the events into the Supabase `raw_events` table.

Here is the exact code that was prepared and needs to be written to `app/api/ingest/equities/route.ts`:

```typescript
import { NextRequest } from "next/server";
import { supabaseAdmin } from "@/lib/supabase";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface RawEvent {
  source: string;
  category: string;
  headline: string;
  body: string | null;
  url: string | null;
  external_id: string;
  meta: Record<string, unknown>;
  published_at: string;
}

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

const UPSTOX_BASE = "https://api.upstox.com/v2";

/** Key Indian indices and top Nifty 50 stocks */
const INSTRUMENTS: Record<string, { key: string; name: string; type: "index" | "equity" }> = {
  "NSE_INDEX|Nifty 50": { key: "NSE_INDEX|Nifty 50", name: "Nifty 50", type: "index" },
  "NSE_INDEX|Nifty Bank": { key: "NSE_INDEX|Nifty Bank", name: "Bank Nifty", type: "index" },
  "BSE_INDEX|SENSEX": { key: "BSE_INDEX|SENSEX", name: "Sensex", type: "index" },
  "NSE_EQ|INE002A01018": { key: "NSE_EQ|INE002A01018", name: "Reliance", type: "equity" },
  "NSE_EQ|INE467B01029": { key: "NSE_EQ|INE467B01029", name: "TCS", type: "equity" },
  "NSE_EQ|INE009A01021": { key: "NSE_EQ|INE009A01021", name: "Infosys", type: "equity" },
  "NSE_EQ|INE040A01034": { key: "NSE_EQ|INE040A01034", name: "HDFC Bank", type: "equity" },
  "NSE_EQ|INE090A01021": { key: "NSE_EQ|INE090A01021", name: "ICICI Bank", type: "equity" },
  "NSE_EQ|INE019A01038": { key: "NSE_EQ|INE019A01038", name: "ITC", type: "equity" },
  "NSE_EQ|INE669E01016": { key: "NSE_EQ|INE669E01016", name: "Bharti Airtel", type: "equity" },
  "NSE_EQ|INE062A01020": { key: "NSE_EQ|INE062A01020", name: "SBI", type: "equity" },
  "NSE_EQ|INE721A01013": { key: "NSE_EQ|INE721A01013", name: "Sun Pharma", type: "equity" },
  "NSE_EQ|INE030A01027": { key: "NSE_EQ|INE030A01027", name: "HUL", type: "equity" },
  "NSE_EQ|INE585B01010": { key: "NSE_EQ|INE585B01010", name: "Maruti Suzuki", type: "equity" },
  "NSE_EQ|INE154A01025": { key: "NSE_EQ|INE154A01025", name: "L&T", type: "equity" },
  "NSE_EQ|INE152A01029": { key: "NSE_EQ|INE152A01029", name: "Kotak Mahindra", type: "equity" },
  "NSE_EQ|INE160A01022": { key: "NSE_EQ|INE160A01022", name: "Wipro", type: "equity" },
  "NSE_EQ|INE176A01028": { key: "NSE_EQ|INE176A01028", name: "Axis Bank", type: "equity" },
};

const THRESHOLDS = {
  PRICE_MOVE_PCT: 1.0,
  BIG_MOVER_PCT: 3.0,
};

// ---------------------------------------------------------------------------
// Upstox API Helpers
// ---------------------------------------------------------------------------

function getAccessToken(): string {
  const token = process.env.UPSTOX_ACCESS_TOKEN;
  if (!token) throw new Error("UPSTOX_ACCESS_TOKEN not set");
  return token;
}

async function fetchUpstoxQuotes(): Promise<Record<string, unknown> | null> {
  const token = getAccessToken();
  const keys = Object.keys(INSTRUMENTS)
    .map((k) => encodeURIComponent(k))
    .join(",");

  const url = `${UPSTOX_BASE}/market-quote/quotes?instrument_key=${keys}`;

  const res = await fetch(url, {
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${token}`,
    },
    cache: "no-store",
  });

  if (!res.ok) {
    const text = await res.text();
    console.error(`[equities] Upstox quotes error ${res.status}:`, text);
    return null;
  }

  const json = await res.json();
  return json?.data || null;
}

async function fetchUpstoxNews(): Promise<Record<string, unknown[]> | null> {
  const token = getAccessToken();

  // Only fetch news for equity instruments (not indices)
  const equityKeys = Object.entries(INSTRUMENTS)
    .filter(([, v]) => v.type === "equity")
    .map(([k]) => encodeURIComponent(k))
    .join(",");

  const url = `${UPSTOX_BASE}/news?category=instrument_keys&instrument_keys=${equityKeys}`;

  const res = await fetch(url, {
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${token}`,
    },
    cache: "no-store",
  });

  if (!res.ok) {
    const text = await res.text();
    console.error(`[equities] Upstox news error ${res.status}:`, text);
    return null;
  }

  const json = await res.json();
  return json?.data || null;
}

// ---------------------------------------------------------------------------
// Event Generation — Price Quotes
// ---------------------------------------------------------------------------

function generateQuoteEvents(
  quotesData: Record<string, unknown>
): { events: RawEvent[]; summary: Record<string, unknown> } {
  const events: RawEvent[] = [];
  const now = new Date().toISOString();
  const dateKey = now.slice(0, 10);

  const summary: Record<string, unknown> = {
    instruments_fetched: 0,
    events_generated: 0,
    big_movers: [] as string[],
  };

  for (const [rawKey, rawQuote] of Object.entries(quotesData)) {
    // Upstox returns keys like "NSE_EQ:RELIANCE" — normalize to pipe format
    const pipeKey = rawKey.replace(":", "|");
    const instrument = INSTRUMENTS[pipeKey];
    if (!instrument) continue;

    const quote = rawQuote as Record<string, unknown>;
    const ohlc = quote.ohlc as Record<string, number> | undefined;
    const lastPrice = quote.last_price as number | undefined;
    const volume = quote.volume as number | undefined;
    const netChange = quote.net_change as number | undefined;
    const symbol = quote.symbol as string | undefined;
    const prevClose = ohlc?.close;

    if (!lastPrice || !prevClose) continue;
    summary.instruments_fetched = (summary.instruments_fetched as number) + 1;

    const changePct = ((lastPrice - prevClose) / prevClose) * 100;
    const direction = changePct >= 0 ? "up" : "down";
    const emoji = changePct >= 0 ? "📈" : "📉";
    const ticker = symbol || instrument.name;

    const baseMeta = {
      instrument_key: pipeKey,
      instrument_type: instrument.type,
      symbol: ticker,
      last_price: lastPrice,
      prev_close: prevClose,
      change_pct: parseFloat(changePct.toFixed(2)),
      volume: volume || 0,
      ohlc: ohlc || {},
      net_change: netChange || 0,
    };

    // Big Mover (>3%)
    if (Math.abs(changePct) >= THRESHOLDS.BIG_MOVER_PCT) {
      events.push({
        source: "upstox",
        category: "equities_india",
        headline: `🔥 ${ticker} Big Move: ${changePct >= 0 ? "+" : ""}${changePct.toFixed(2)}% (₹${lastPrice.toFixed(2)})`,
        body: `${instrument.name} has moved ${changePct.toFixed(2)}% from previous close ₹${prevClose.toFixed(2)} to ₹${lastPrice.toFixed(2)}. Volume: ${(volume || 0).toLocaleString()}.`,
        url: null,
        external_id: `upstox:big_mover:${ticker}:${dateKey}`,
        meta: { ...baseMeta, event_type: "big_mover" },
        published_at: now,
      });
      (summary.big_movers as string[]).push(`${ticker} ${changePct >= 0 ? "+" : ""}${changePct.toFixed(2)}%`);
    }
    // Price Move (>1%)
    else if (Math.abs(changePct) >= THRESHOLDS.PRICE_MOVE_PCT) {
      events.push({
        source: "upstox",
        category: "equities_india",
        headline: `${emoji} ${ticker} ${direction === "up" ? "Rises" : "Falls"}: ${changePct >= 0 ? "+" : ""}${changePct.toFixed(2)}% (₹${lastPrice.toFixed(2)})`,
        body: `${instrument.name} moved from ₹${prevClose.toFixed(2)} to ₹${lastPrice.toFixed(2)}. Volume: ${(volume || 0).toLocaleString()}.`,
        url: null,
        external_id: `upstox:price_move:${ticker}:${dateKey}`,
        meta: { ...baseMeta, event_type: "price_move", direction },
        published_at: now,
      });
    }
    // Baseline (always emit for indices so we have a snapshot)
    else if (instrument.type === "index") {
      events.push({
        source: "upstox",
        category: "equities_india",
        headline: `📊 ${ticker}: ₹${lastPrice.toFixed(2)} (${changePct >= 0 ? "+" : ""}${changePct.toFixed(2)}%)`,
        body: `${instrument.name} at ₹${lastPrice.toFixed(2)}. Open: ₹${ohlc?.open?.toFixed(2) || "?"}, High: ₹${ohlc?.high?.toFixed(2) || "?"}, Low: ₹${ohlc?.low?.toFixed(2) || "?"}. Change: ${changePct.toFixed(2)}%.`,
        url: null,
        external_id: `upstox:baseline:${ticker}:${dateKey}`,
        meta: { ...baseMeta, event_type: "baseline" },
        published_at: now,
      });
    }
  }

  summary.events_generated = events.length;
  return { events, summary };
}

// ---------------------------------------------------------------------------
// Event Generation — News
// ---------------------------------------------------------------------------

function generateNewsEvents(
  newsData: Record<string, unknown[]>
): { events: RawEvent[]; articleCount: number } {
  const events: RawEvent[] = [];
  const seenLinks = new Set<string>();

  for (const [instrumentKey, articles] of Object.entries(newsData)) {
    if (!Array.isArray(articles)) continue;

    const pipeKey = instrumentKey.replace(":", "|");
    const instrument = INSTRUMENTS[pipeKey];

    for (const article of articles) {
      const art = article as Record<string, unknown>;
      const heading = art.heading as string | undefined;
      const artSummary = art.summary as string | undefined;
      const link = art.article_link as string | undefined;
      const publishedTime = art.published_time as number | undefined;

      if (!heading) continue;
      if (link && seenLinks.has(link)) continue;
      if (link) seenLinks.add(link);

      const publishedAt = publishedTime
        ? new Date(publishedTime).toISOString()
        : new Date().toISOString();

      events.push({
        source: "upstox",
        category: "equities_india",
        headline: heading,
        body: artSummary || null,
        url: link || null,
        external_id: `upstox:news:${link || heading}`,
        meta: {
          event_type: "news",
          instrument_key: pipeKey,
          instrument_name: instrument?.name || instrumentKey,
          thumbnail: art.thumbnail || null,
        },
        published_at: publishedAt,
      });
    }
  }

  return { events, articleCount: events.length };
}

// ---------------------------------------------------------------------------
// Database Insert (dedup by external_id)
// ---------------------------------------------------------------------------

async function insertEvents(events: RawEvent[]): Promise<{ inserted: number; skipped: number }> {
  let inserted = 0;
  let skipped = 0;

  for (const event of events) {
    const { error } = await supabaseAdmin
      .from("raw_events")
      .upsert(
        {
          source: event.source,
          category: event.category,
          headline: event.headline,
          body: event.body,
          url: event.url,
          external_id: event.external_id,
          meta: event.meta,
          published_at: event.published_at,
        },
        { onConflict: "external_id", ignoreDuplicates: true }
      );

    if (error) {
      console.error(`[equities] Insert error:`, error.message);
      skipped++;
    } else {
      inserted++;
    }
  }

  return { inserted, skipped };
}

// ---------------------------------------------------------------------------
// Main Handler
// ---------------------------------------------------------------------------

export async function GET(request: NextRequest) {
  const start = Date.now();

  try {
    const results: Record<string, unknown> = {};

    // ── 1. Fetch Market Quotes ──
    try {
      const quotesData = await fetchUpstoxQuotes();
      if (quotesData) {
        const { events, summary } = generateQuoteEvents(quotesData);
        const { inserted, skipped } = await insertEvents(events);
        results.market_quotes = { ...summary, inserted, skipped };
      } else {
        results.market_quotes = { error: "Failed to fetch quotes (token expired?)" };
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error("[equities] Quote fetch error:", msg);
      results.market_quotes = { error: msg };
    }

    // ── 2. Fetch News ──
    try {
      const newsData = await fetchUpstoxNews();
      if (newsData) {
        const { events: newsEvents, articleCount } = generateNewsEvents(newsData);
        const { inserted, skipped } = await insertEvents(newsEvents);
        results.news = { articles_fetched: articleCount, inserted, skipped };
      } else {
        results.news = { error: "Failed to fetch news (token expired?)" };
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error("[equities] News fetch error:", msg);
      results.news = { error: msg };
    }

    return Response.json({
      ok: true,
      timestamp: new Date().toISOString(),
      elapsed_ms: Date.now() - start,
      results,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[equities] Unhandled error:", msg);
    return Response.json(
      { ok: false, error: msg, elapsed_ms: Date.now() - start },
      { status: 500 }
    );
  }
}
```

### 2. Update `scripts/vps-runner.js`
The next step will be to add a new block to the `vps-runner.js` to hit `http://localhost:3000/api/ingest/equities` on a schedule, just like the other ingest endpoints.

### 3. Verification
Verify the frontend "Equities" tab is fetching the new events properly.

> [!WARNING]
> Upstox Access Tokens expire daily at midnight IST. If the API suddenly stops working, a new token needs to be generated and updated in `.env.local`.

---

**End of Context Document.** You are ready to resume in the new workspace!
