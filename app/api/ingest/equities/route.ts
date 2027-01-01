import { allowJob, unauthorized } from "@/lib/access";
import { NextRequest } from "next/server";
import { supabaseAdmin } from "@/lib/supabase";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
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

/** Top Indian financial news RSS feeds for real-time equity coverage */
const EQUITY_RSS_FEEDS = [
  { url: "https://economictimes.indiatimes.com/markets/rssfeeds/1977021501.cms", name: "Economic Times Markets" },
  { url: "https://economictimes.indiatimes.com/markets/stocks/rssfeeds/2146842.cms", name: "ET Stocks" },
  { url: "https://www.livemint.com/rss/markets", name: "LiveMint Markets" },
  { url: "https://www.livemint.com/rss/companies", name: "LiveMint Companies" },
  { url: "https://www.business-standard.com/rss/markets-106.rss", name: "Business Standard" },
];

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
// RSS News Fetching — Indian Financial News
// ---------------------------------------------------------------------------

function extractTag(xml: string, tag: string): string | null {
  const cdataRegex = new RegExp(
    `<${tag}[^>]*>\\s*<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>\\s*<\\/${tag}>`,
    "i"
  );
  const cdataMatch = cdataRegex.exec(xml);
  if (cdataMatch) return cdataMatch[1].trim();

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
    .replace(/&nbsp;/g, " ")
    .replace(/&#8230;/g, "…")
    .replace(/&#8211;/g, "–")
    .replace(/&rsquo;/g, "\u2019")
    .replace(/&lsquo;/g, "\u2018")
    .replace(/&rdquo;/g, "\u201D")
    .replace(/&ldquo;/g, "\u201C")
    .replace(/&mdash;/g, "\u2014")
    .replace(/&ndash;/g, "–");
}

function parseEquityRSSItems(xml: string, feedName: string): RawEvent[] {
  const events: RawEvent[] = [];
  const itemRegex = /<item[\s>]([\s\S]*?)<\/item>/gi;
  let match;

  while ((match = itemRegex.exec(xml)) !== null) {
    const itemXml = match[1];

    const title = extractTag(itemXml, "title");
    const link = extractTag(itemXml, "link");
    const pubDate = extractTag(itemXml, "pubDate");
    const creator = extractTag(itemXml, "dc:creator") || extractTag(itemXml, "author");

    const rawContent =
      extractTag(itemXml, "content:encoded") ||
      extractTag(itemXml, "description") ||
      "";

    if (!title || title === "[Removed]") continue;

    // Clean HTML tags and boilerplate
    let cleanDesc = rawContent
      .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, "")
      .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, "")
      .replace(/<img[^>]*>/gi, "")  // strip inline images
      .replace(/<[^>]*>/g, " ")
      .replace(/The post .* appeared first on .*/gi, "")
      .replace(/\[\+[\d\s]+chars\]/gi, "")
      .replace(/\s+/g, " ")
      .trim();

    cleanDesc = decodeHTMLEntities(cleanDesc);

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

    // Extract thumbnail from enclosure or media:content
    const enclosureMatch = itemXml.match(/url="([^"]+\.(?:jpg|jpeg|png|webp)[^"]*)"/i);
    const thumbnail = enclosureMatch ? enclosureMatch[1] : null;

    events.push({
      source: "rss",
      category: "equities_india",
      headline: decodeHTMLEntities(title.trim()),
      body: cleanDesc || null,
      url: link ? link.trim() : null,
      external_id: `rss:eq:${feedName}:${link ? link.trim() : title.trim()}`,
      meta: {
        event_type: "news",
        feed_name: feedName,
        author: creator ? decodeHTMLEntities(creator.trim()) : null,
        tags: tags.slice(0, 5),
        thumbnail,
      },
      published_at: pubDate
        ? new Date(pubDate).toISOString()
        : new Date().toISOString(),
    });
  }

  return events;
}

async function fetchEquityRSSNews(): Promise<RawEvent[]> {
  const allEvents: RawEvent[] = [];

  const fetchPromises = EQUITY_RSS_FEEDS.map(async (feed) => {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 6000); // 6s timeout for Vercel

      const res = await fetch(feed.url, {
        cache: "no-store",
        signal: controller.signal,
        headers: {
          "User-Agent": "Riftlynx/1.0 (Finance Intelligence Bot)",
          Accept: "application/rss+xml, application/xml, text/xml",
        },
      });

      clearTimeout(timeoutId);

      if (!res.ok) {
        console.warn(`[equities] RSS fetch failed for ${feed.name}: ${res.status}`);
        return [];
      }

      const xml = await res.text();
      const items = parseEquityRSSItems(xml, feed.name);

      // Take up to 10 most recent articles per outlet
      return items.slice(0, 10);
    } catch (err) {
      console.warn(
        `[equities] RSS error for ${feed.name}:`,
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
// Event Generation — Price Quotes
// ---------------------------------------------------------------------------

function generateQuoteEvents(
  quotesData: Record<string, unknown>
): { events: RawEvent[]; summary: Record<string, unknown> } {
  const events: RawEvent[] = [];
  const now = new Date().toISOString();
  const dateKey = now.slice(0, 13); // hourly slots "YYYY-MM-DDTHH"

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

async function insertEvents(events: RawEvent[]): Promise<{ inserted: number; skipped: number; errors: string[] }> {
  let inserted = 0;
  let skipped = 0;
  const errors: string[] = [];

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
        { onConflict: "source,external_id", ignoreDuplicates: true }
      );

    if (error) {
      console.error(`[equities] Insert error:`, error.message);
      errors.push(error.message);
      skipped++;
    } else {
      inserted++;
    }
  }

  return { inserted, skipped, errors };
}

// ---------------------------------------------------------------------------
// Main Handler
// ---------------------------------------------------------------------------

export async function GET(request: NextRequest) {
  if (!allowJob(request)) return unauthorized();
  const start = Date.now();

  try {
    const results: Record<string, unknown> = {};

    // ── 1. Fetch Market Quotes ──
    try {
      const quotesData = await fetchUpstoxQuotes();
      if (quotesData) {
        const { events, summary } = generateQuoteEvents(quotesData);
        const { inserted, skipped, errors } = await insertEvents(events);
        results.market_quotes = { ...summary, inserted, skipped, errors };
      } else {
        results.market_quotes = { error: "Failed to fetch quotes (token expired?)" };
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error("[equities] Quote fetch error:", msg);
      results.market_quotes = { error: msg };
    }

    // ── 2. Fetch Upstox News ──
    try {
      const newsData = await fetchUpstoxNews();
      if (newsData) {
        const { events: newsEvents, articleCount } = generateNewsEvents(newsData);
        const { inserted, skipped, errors } = await insertEvents(newsEvents);
        results.upstox_news = { articles_fetched: articleCount, inserted, skipped, errors };
      } else {
        results.upstox_news = { error: "Failed to fetch news (token expired?)" };
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error("[equities] Upstox news error:", msg);
      results.upstox_news = { error: msg };
    }

    // ── 3. Fetch Indian Financial News via RSS ──
    try {
      const rssEvents = await fetchEquityRSSNews();
      const { inserted, skipped, errors } = await insertEvents(rssEvents);
      results.rss_news = {
        feeds_count: EQUITY_RSS_FEEDS.length,
        articles_fetched: rssEvents.length,
        inserted,
        skipped,
        errors,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error("[equities] RSS news error:", msg);
      results.rss_news = { error: msg };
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
