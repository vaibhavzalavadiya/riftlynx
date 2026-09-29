import { NextRequest } from "next/server";
import { supabaseAdmin } from "@/lib/supabase";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface DeltaTicker {
  symbol: string;
  description: string;
  underlying_asset_symbol: string;
  contract_type: string;
  mark_price: string | null;
  spot_price: string | null;
  volume: number;
  turnover_usd: number;
  mark_change_24h: string | null;
  oi: string;
  oi_value_usd: string;
  funding_rate: string | null;
  high: number;
  low: number;
  open: number;
  close: number;
  top_tag: string;
  product_id: number;
  tags: string[];
  quotes: {
    best_bid: string | null;
    best_ask: string | null;
    bid_size: string | null;
    ask_size: string | null;
  };
}

interface CryptoSnapshot {
  symbol: string;
  mark_price: number;
  spot_price: number | null;
  volume: number;
  turnover_usd: number;
  oi_usd: number;
  funding_rate: number | null;
  change_24h: number;
  high_24h: number | null;
  low_24h: number | null;
  best_bid: string | null;
  best_ask: string | null;
  updated_at: string;
}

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
// Config
// ---------------------------------------------------------------------------

const DELTA_BASE =
  process.env.DELTA_BASE_URL || "https://api.india.delta.exchange";

/** Major crypto perpetuals to track */
const TRACKED_SYMBOLS = [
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

/** Thresholds for detecting significant market events */
const THRESHOLDS = {
  VOLUME_SPIKE_MULTIPLIER: 2.0, // 2x previous volume
  PRICE_MOVE_PCT: 3.0, // ±3% move
  OI_CHANGE_PCT: 15.0, // ±15% OI change
  FUNDING_RATE_EXTREME: 0.001, // abs > 0.1%
};

/** Top real-time crypto news RSS feeds */
const RSS_FEEDS = [
  { url: "https://www.coindesk.com/arc/outboundfeeds/rss/", name: "CoinDesk" },
  { url: "https://cointelegraph.com/rss", name: "CoinTelegraph" },
  { url: "https://decrypt.co/feed", name: "Decrypt" },
  { url: "https://cryptoslate.com/feed/", name: "CryptoSlate" },
  { url: "https://bitcoinmagazine.com/.rss/full/", name: "Bitcoin Magazine" },
];


// ---------------------------------------------------------------------------
// Delta Exchange: Fetch + Smart Event Detection
// ---------------------------------------------------------------------------

async function fetchDeltaTickers(): Promise<DeltaTicker[]> {
  const url = `${DELTA_BASE}/v2/tickers`;
  const res = await fetch(url, { cache: "no-store" });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Delta Exchange API error (${res.status}): ${text}`);
  }

  const json = await res.json();
  if (!json.success || !Array.isArray(json.result)) {
    throw new Error(`Delta Exchange API: unexpected response shape`);
  }

  return json.result.filter((t: DeltaTicker) =>
    TRACKED_SYMBOLS.includes(t.symbol)
  );
}

async function loadPreviousSnapshots(): Promise<Map<string, CryptoSnapshot>> {
  const { data } = await supabaseAdmin
    .from("crypto_snapshots")
    .select("*")
    .in("symbol", TRACKED_SYMBOLS);

  const map = new Map<string, CryptoSnapshot>();
  if (data) {
    for (const row of data) {
      map.set(row.symbol, row as CryptoSnapshot);
    }
  }
  return map;
}

async function upsertSnapshots(
  tickers: DeltaTicker[]
): Promise<void> {
  const rows = tickers
    .filter((t) => t.mark_price)
    .map((t) => ({
      symbol: t.symbol,
      mark_price: parseFloat(t.mark_price!),
      spot_price: t.spot_price ? parseFloat(t.spot_price) : null,
      volume: t.volume,
      turnover_usd: t.turnover_usd,
      oi_usd: parseFloat(t.oi_value_usd),
      funding_rate: t.funding_rate ? parseFloat(t.funding_rate) : null,
      change_24h: t.mark_change_24h ? parseFloat(t.mark_change_24h) : 0,
      high_24h: t.high,
      low_24h: t.low,
      best_bid: t.quotes?.best_bid,
      best_ask: t.quotes?.best_ask,
      updated_at: new Date().toISOString(),
    }));

  if (rows.length > 0) {
    const { error } = await supabaseAdmin
      .from("crypto_snapshots")
      .upsert(rows, { onConflict: "symbol" });

    if (error) {
      console.error("Failed to upsert crypto_snapshots:", error.message);
    }
  }
}

function detectMarketEvents(
  tickers: DeltaTicker[],
  prevSnapshots: Map<string, CryptoSnapshot>
): RawEvent[] {
  const events: RawEvent[] = [];
  const now = new Date().toISOString();
  // Use hourly slots so market events can be captured multiple times per day
  // e.g., "2026-09-29T14" instead of just "2026-09-29"
  const dateKey = now.slice(0, 13); // "YYYY-MM-DDTHH"

  for (const t of tickers) {
    if (!t.mark_price) continue;

    const price = parseFloat(t.mark_price);
    const spotPrice = t.spot_price ? parseFloat(t.spot_price) : null;
    const change24h = t.mark_change_24h ? parseFloat(t.mark_change_24h) : 0;
    const fundingRate = t.funding_rate ? parseFloat(t.funding_rate) : null;
    const oiUsd = parseFloat(t.oi_value_usd);
    const ticker = t.underlying_asset_symbol;
    const prev = prevSnapshots.get(t.symbol);

    const baseMeta = {
      symbol: t.symbol,
      ticker,
      mark_price: price,
      spot_price: spotPrice,
      volume: t.volume,
      turnover_usd: t.turnover_usd,
      oi_usd: oiUsd,
      funding_rate: fundingRate,
      change_24h: change24h,
      high_24h: t.high,
      low_24h: t.low,
      contract_type: t.contract_type,
      product_id: t.product_id,
    };

    // ── Price Breakout / Crash ──
    if (Math.abs(change24h) >= THRESHOLDS.PRICE_MOVE_PCT) {
      const direction = change24h > 0 ? "Breakout" : "Crash";
      const emoji = change24h > 0 ? "📈" : "📉";
      const changeStr =
        change24h > 0
          ? `+${change24h.toFixed(2)}%`
          : `${change24h.toFixed(2)}%`;

      events.push({
        source: "delta_exchange",
        category: "crypto",
        headline: `${emoji} ${ticker} Price ${direction}: ${changeStr} ($${price.toLocaleString()})`,
        body: `24h Range: $${t.low.toLocaleString()} — $${t.high.toLocaleString()} | Volume: ${t.volume.toLocaleString()} contracts | Turnover: $${Math.round(t.turnover_usd).toLocaleString()}`,
        url: null,
        external_id: `delta:price_move:${t.symbol}:${dateKey}`,
        meta: { ...baseMeta, event_type: "price_move", direction },
        published_at: now,
      });
    }

    // ── Volume Spike (compare to previous snapshot) ──
    if (prev && prev.turnover_usd > 0) {
      const volRatio = t.turnover_usd / prev.turnover_usd;
      if (volRatio >= THRESHOLDS.VOLUME_SPIKE_MULTIPLIER) {
        events.push({
          source: "delta_exchange",
          category: "crypto",
          headline: `🔥 ${ticker} Volume Spike: ${volRatio.toFixed(1)}x surge ($${Math.round(prev.turnover_usd).toLocaleString()} → $${Math.round(t.turnover_usd).toLocaleString()})`,
          body: `Volume surged from ${prev.volume.toLocaleString()} to ${t.volume.toLocaleString()} contracts. Price: $${price.toLocaleString()} (${change24h > 0 ? "+" : ""}${change24h.toFixed(2)}%)`,
          url: null,
          external_id: `delta:vol_spike:${t.symbol}:${dateKey}`,
          meta: {
            ...baseMeta,
            event_type: "volume_spike",
            volume_ratio: volRatio,
            prev_turnover_usd: prev.turnover_usd,
            prev_volume: prev.volume,
          },
          published_at: now,
        });
      }
    }

    // ── OI Surge / Drop ──
    if (prev && prev.oi_usd > 0) {
      const oiChangePct = ((oiUsd - prev.oi_usd) / prev.oi_usd) * 100;
      if (Math.abs(oiChangePct) >= THRESHOLDS.OI_CHANGE_PCT) {
        const direction = oiChangePct > 0 ? "Surge" : "Drop";
        const emoji = oiChangePct > 0 ? "📊" : "📉";

        events.push({
          source: "delta_exchange",
          category: "crypto",
          headline: `${emoji} ${ticker} OI ${direction}: ${oiChangePct > 0 ? "+" : ""}${oiChangePct.toFixed(1)}% ($${Math.round(prev.oi_usd).toLocaleString()} → $${Math.round(oiUsd).toLocaleString()})`,
          body: `Open Interest changed significantly. Price: $${price.toLocaleString()} (${change24h > 0 ? "+" : ""}${change24h.toFixed(2)}%) | Funding Rate: ${fundingRate !== null ? (fundingRate * 100).toFixed(4) + "%" : "N/A"}`,
          url: null,
          external_id: `delta:oi_change:${t.symbol}:${dateKey}`,
          meta: {
            ...baseMeta,
            event_type: "oi_change",
            oi_change_pct: oiChangePct,
            prev_oi_usd: prev.oi_usd,
          },
          published_at: now,
        });
      }
    }

    // ── Funding Rate Extreme ──
    if (
      fundingRate !== null &&
      Math.abs(fundingRate) >= THRESHOLDS.FUNDING_RATE_EXTREME
    ) {
      const bias = fundingRate > 0 ? "bullish (longs pay shorts)" : "bearish (shorts pay longs)";
      const emoji = fundingRate > 0 ? "🟢" : "🔴";

      events.push({
        source: "delta_exchange",
        category: "crypto",
        headline: `${emoji} ${ticker} Funding Rate Extreme: ${(fundingRate * 100).toFixed(4)}% — ${bias}`,
        body: `Price: $${price.toLocaleString()} (${change24h > 0 ? "+" : ""}${change24h.toFixed(2)}%) | OI: $${Math.round(oiUsd).toLocaleString()} | High probability of mean-reversion squeeze`,
        url: null,
        external_id: `delta:funding:${t.symbol}:${dateKey}`,
        meta: {
          ...baseMeta,
          event_type: "funding_extreme",
          funding_bias: bias,
        },
        published_at: now,
      });
    }

    // ── First Run: Always log a baseline snapshot as event (no previous data) ──
    if (!prev) {
      events.push({
        source: "delta_exchange",
        category: "crypto",
        headline: `${ticker} Baseline: $${price.toLocaleString()} (${change24h > 0 ? "+" : ""}${change24h.toFixed(2)}%)`,
        body: `Vol: ${t.volume.toLocaleString()} contracts ($${Math.round(t.turnover_usd).toLocaleString()}) | OI: $${Math.round(oiUsd).toLocaleString()} | Funding: ${fundingRate !== null ? (fundingRate * 100).toFixed(4) + "%" : "N/A"}`,
        url: null,
        external_id: `delta:baseline:${t.symbol}:${dateKey}`,
        meta: { ...baseMeta, event_type: "baseline" },
        published_at: now,
      });
    }
  }

  return events;
}

// ---------------------------------------------------------------------------
// RSS News Fetching
// ---------------------------------------------------------------------------

function parseRSSItems(
  xml: string,
  feedName: string
): RawEvent[] {
  const events: RawEvent[] = [];

  // Match <item> elements including attributes
  const itemRegex = /<item[\s>]([\s\S]*?)<\/item>/gi;
  let match;

  while ((match = itemRegex.exec(xml)) !== null) {
    const itemXml = match[1];

    const title = extractTag(itemXml, "title");
    const link = extractTag(itemXml, "link");
    const pubDate = extractTag(itemXml, "pubDate");
    const creator = extractTag(itemXml, "dc:creator") || extractTag(itemXml, "author");

    // Look for content:encoded first (richer full text), fall back to description
    const rawContent =
      extractTag(itemXml, "content:encoded") ||
      extractTag(itemXml, "description") ||
      "";

    if (!title || title === "[Removed]") continue;

    // Clean HTML tags, styles, scripts, and CMS boilerplates
    let cleanDesc = rawContent
      .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, "")
      .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, "")
      .replace(/<[^>]*>/g, " ")
      .replace(/The post .* appeared first on .*/gi, "")
      .replace(/The post .* appeared first on .*?(\.|$)/gi, "")
      .replace(/\[\+[\d\s]+chars\]/gi, "")
      .replace(/\s+/g, " ")
      .trim();

    cleanDesc = decodeHTMLEntities(cleanDesc);

    // Keep up to 750 characters of actual reporting text
    if (cleanDesc.length > 750) {
      cleanDesc = cleanDesc.slice(0, 747).replace(/\s+\S*$/, "") + "...";
    }

    // Extract tags/categories
    const categoryMatches = itemXml.matchAll(
      /<category[^>]*>(?:<!\[CDATA\[([\s\S]*?)\]\]>|([^<]*))<\/category>/gi
    );
    const tags: string[] = [];
    for (const cm of categoryMatches) {
      const tag = (cm[1] || cm[2] || "").trim();
      if (tag && !tags.includes(tag) && tag.length < 35 && !tag.startsWith("http")) {
        tags.push(decodeHTMLEntities(tag));
      }
    }

    events.push({
      source: "rss",
      category: "crypto",
      headline: decodeHTMLEntities(title.trim()),
      body: cleanDesc || null,
      url: link ? link.trim() : null,
      external_id: `rss:${feedName}:${link ? link.trim() : title.trim()}`,
      meta: {
        feed_name: feedName,
        author: creator ? decodeHTMLEntities(creator.trim()) : null,
        tags: tags.slice(0, 5),
      },
      published_at: pubDate
        ? new Date(pubDate).toISOString()
        : new Date().toISOString(),
    });
  }

  return events;
}

function extractTag(xml: string, tag: string): string | null {
  // Handle CDATA: <tag ...><![CDATA[...]]></tag>
  const cdataRegex = new RegExp(
    `<${tag}[^>]*>\\s*<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>\\s*<\\/${tag}>`,
    "i"
  );
  const cdataMatch = cdataRegex.exec(xml);
  if (cdataMatch) return cdataMatch[1].trim();

  // Handle plain text: <tag ...>...</tag>
  const plainRegex = new RegExp(
    `<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`,
    "i"
  );
  const plainMatch = plainRegex.exec(xml);
  if (plainMatch) return plainMatch[1].trim();

  return null;
}

function decodeHTMLEntities(text: string): string {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&#8217;/g, "\u2019")
    .replace(/&#8216;/g, "\u2018")
    .replace(/&#8220;/g, "\u201C")
    .replace(/&#8221;/g, "\u201D")
    .replace(/&#8212;/g, "\u2014")
    .replace(/&nbsp;/g, " ");
}

async function fetchRSSNews(): Promise<RawEvent[]> {
  const allEvents: RawEvent[] = [];

  const fetchPromises = RSS_FEEDS.map(async (feed) => {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 6000);

      const res = await fetch(feed.url, {
        cache: "no-store",
        signal: controller.signal,
        headers: {
          "User-Agent": "Nexovue/1.0 (Market Intelligence Bot)",
          Accept: "application/rss+xml, application/xml, text/xml",
        },
      });

      clearTimeout(timeoutId);

      if (!res.ok) {
        console.warn(`RSS fetch failed for ${feed.name}: ${res.status}`);
        return [];
      }

      const xml = await res.text();
      const items = parseRSSItems(xml, feed.name);

      // Take up to 8 most recent articles per outlet
      return items.slice(0, 8);
    } catch (err) {
      console.warn(
        `RSS error for ${feed.name}:`,
        err instanceof Error ? err.message : String(err)
      );
      return [];
    }
  });

  const results = await Promise.all(fetchPromises);
  results.forEach(items => allEvents.push(...items));

  return allEvents;
}


// ---------------------------------------------------------------------------
// Upsert into Supabase
// ---------------------------------------------------------------------------

async function upsertEvents(
  events: RawEvent[]
): Promise<{ inserted: number; skipped: number }> {
  if (events.length === 0) {
    return { inserted: 0, skipped: 0 };
  }

  const { data, error } = await supabaseAdmin
    .from("raw_events")
    .upsert(events, {
      onConflict: "source,external_id",
      ignoreDuplicates: true,
    })
    .select("id");

  if (error) {
    throw new Error(`Supabase upsert error: ${error.message}`);
  }

  const inserted = data?.length ?? 0;
  return { inserted, skipped: events.length - inserted };
}

// ---------------------------------------------------------------------------
// Route handler
// ---------------------------------------------------------------------------

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

export async function GET(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  const isDev = process.env.NODE_ENV === "development";
  if (cronSecret && !isDev) {
    const authHeader = request.headers.get("authorization");
    if (authHeader !== `Bearer ${cronSecret}`) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }
  }

  const startTime = Date.now();
  const results: Record<string, unknown> = {};
  const errors: string[] = [];

  // ── 1. Fetch Delta Exchange Tickers + Detect Significant Events ──
  try {
    const tickers = await fetchDeltaTickers();
    const prevSnapshots = await loadPreviousSnapshots();
    const marketEvents = detectMarketEvents(tickers, prevSnapshots);

    // Save current state for next comparison
    await upsertSnapshots(tickers);

    // Insert significant events
    const marketResult = await upsertEvents(marketEvents);
    results.market_events = {
      tickers_fetched: tickers.length,
      events_detected: marketEvents.length,
      event_types: marketEvents.map(
        (e) => (e.meta as Record<string, unknown>).event_type
      ),
      ...marketResult,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    errors.push(`market_events: ${message}`);
    results.market_events = { error: message };
  }

  // ── 2. Fetch Crypto News via RSS ──
  try {
    const newsEvents = await fetchRSSNews();
    const newsResult = await upsertEvents(newsEvents);
    results.crypto_news = {
      articles_fetched: newsEvents.length,
      ...newsResult,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    errors.push(`crypto_news: ${message}`);
    results.crypto_news = { error: message };
  }

  const elapsed = Date.now() - startTime;

  return Response.json({
    ok: errors.length === 0,
    timestamp: new Date().toISOString(),
    elapsed_ms: elapsed,
    results,
    ...(errors.length > 0 ? { errors } : {}),
  });
}
