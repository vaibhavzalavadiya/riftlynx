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
// India Macro News RSS Feeds
// ---------------------------------------------------------------------------

const INDIA_MACRO_RSS_FEEDS = [
  // Economy & Policy
  { url: "https://economictimes.indiatimes.com/news/economy/rssfeeds/1373380680.cms", name: "ET Economy", defaultCategory: "india_macro" },
  { url: "https://economictimes.indiatimes.com/news/economy/policy/rssfeeds/1373381332.cms", name: "ET Policy", defaultCategory: "india_macro" },
  { url: "https://economictimes.indiatimes.com/news/economy/finance/rssfeeds/1373381252.cms", name: "ET Finance", defaultCategory: "india_macro" },
  { url: "https://economictimes.indiatimes.com/news/economy/indicators/rssfeeds/1373381292.cms", name: "ET Indicators", defaultCategory: "india_macro" },
  // Moneycontrol Economy
  { url: "https://www.moneycontrol.com/rss/economy.xml", name: "Moneycontrol Economy", defaultCategory: "india_macro" },
  // LiveMint Economy
  { url: "https://www.livemint.com/rss/economy", name: "LiveMint Economy", defaultCategory: "india_macro" },
  // Business Standard Economy
  { url: "https://www.business-standard.com/rss/economy-policy-102.rss", name: "BS Economy & Policy", defaultCategory: "india_macro" },
];

// ---------------------------------------------------------------------------
// India-specific FRED data (available for India)
// ---------------------------------------------------------------------------

const INDIA_FRED_SERIES = [
  { id: "DEXINUS", name: "USD/INR Exchange Rate", ticker: "USDINR", unit: "INR" },
  { id: "INDCPIALLMINMEI", name: "India CPI (All Items)", ticker: "INDIA_CPI", unit: "index" },
  { id: "IRSTCI01INM156N", name: "India Repo Rate (RBI)", ticker: "RBI_REPO", unit: "%" },
];

const FRED_API_BASE = "https://api.stlouisfed.org/fred";

// ---------------------------------------------------------------------------
// FRED Helpers
// ---------------------------------------------------------------------------

function getFredApiKey(): string | null {
  return process.env.FRED_API_KEY || null;
}

async function fetchFredSeries(seriesId: string, apiKey: string): Promise<{ value: number; date: string } | null> {
  try {
    const url = `${FRED_API_BASE}/series/observations?series_id=${seriesId}&api_key=${apiKey}&file_type=json&sort_order=desc&limit=2`;
    const res = await fetch(url, { cache: "no-store" });

    if (!res.ok) {
      console.warn(`[india-macro] FRED error for ${seriesId}: ${res.status}`);
      return null;
    }

    const data = await res.json();
    const obs = data.observations;
    if (!obs || obs.length === 0) return null;

    const current = obs.find((o: { value: string }) => o.value !== ".");
    if (!current) return null;

    return { value: parseFloat(current.value), date: current.date };
  } catch (err) {
    console.warn(`[india-macro] FRED fetch error for ${seriesId}:`, err instanceof Error ? err.message : String(err));
    return null;
  }
}

async function fetchIndiaFredData(): Promise<{ events: RawEvent[]; snapshots: Record<string, unknown>[] }> {
  const apiKey = getFredApiKey();
  if (!apiKey) return { events: [], snapshots: [] };

  const events: RawEvent[] = [];
  const snapshots: Record<string, unknown>[] = [];
  const now = new Date().toISOString();

  // Load prev snapshots
  const { data: prevSnaps } = await supabaseAdmin
    .from("macro_snapshots")
    .select("indicator, value, period")
    .in("indicator", INDIA_FRED_SERIES.map((s) => s.ticker));

  const prevMap = new Map<string, { value: number; period: string }>();
  if (prevSnaps) {
    for (const snap of prevSnaps) {
      const existing = prevMap.get(snap.indicator);
      if (!existing || snap.period > existing.period) {
        prevMap.set(snap.indicator, { value: snap.value, period: snap.period });
      }
    }
  }

  for (const series of INDIA_FRED_SERIES) {
    const result = await fetchFredSeries(series.id, apiKey);
    if (!result) continue;

    const prev = prevMap.get(series.ticker);
    const changePct = prev ? ((result.value - prev.value) / Math.abs(prev.value)) * 100 : 0;

    snapshots.push({
      indicator: series.ticker,
      name: series.name,
      value: result.value,
      prev_value: prev?.value ?? null,
      change_pct: parseFloat(changePct.toFixed(4)),
      unit: series.unit,
      period: result.date,
      source: "fred",
      category: "india_macro",
      updated_at: now,
    });

    const valueStr = series.unit === "%" ? `${result.value.toFixed(2)}%` : result.value.toLocaleString("en-IN", { maximumFractionDigits: 2 });
    const changeStr = prev ? ` (${changePct >= 0 ? "+" : ""}${changePct.toFixed(2)}%)` : "";
    const emoji = Math.abs(changePct) >= 1.0 ? (changePct > 0 ? "📈" : "📉") : "📊";

    events.push({
      source: "fred_api",
      category: "india_macro",
      headline: `${emoji} ${series.name}: ${valueStr}${changeStr}`,
      body: `Latest data for ${series.name} (${series.ticker}): ${valueStr} as of ${result.date}.${prev ? ` Previous: ${series.unit === "%" ? prev.value.toFixed(2) + "%" : prev.value.toLocaleString("en-IN", { maximumFractionDigits: 2 })}.` : ""}`,
      url: null,
      external_id: `fred:india:${series.id}:${result.date}`,
      meta: {
        event_type: Math.abs(changePct) >= 1.0 ? "significant_move" : "macro_baseline",
        ticker: series.ticker,
        series_id: series.id,
        value: result.value,
        prev_value: prev?.value ?? null,
        change_pct: changePct,
        unit: series.unit,
        date: result.date,
      },
      published_at: now,
    });
  }

  return { events, snapshots };
}

// ---------------------------------------------------------------------------
// RSS News Parsing
// ---------------------------------------------------------------------------

function extractTag(xml: string, tag: string): string | null {
  const cdataRegex = new RegExp(`<${tag}[^>]*>\\s*<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>\\s*<\\/${tag}>`, "i");
  const cdataMatch = cdataRegex.exec(xml);
  if (cdataMatch) return cdataMatch[1].trim();

  const plainRegex = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i");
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

function parseIndiaRSSItems(xml: string, feedName: string, defaultCategory: string): RawEvent[] {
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

    let cleanDesc = rawContent
      .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, "")
      .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, "")
      .replace(/<img[^>]*>/gi, "")
      .replace(/<[^>]*>/g, " ")
      .replace(/The post .* appeared first on .*/gi, "")
      .replace(/\[\+[\d\s]+chars\]/gi, "")
      .replace(/\s+/g, " ")
      .trim();

    cleanDesc = decodeHTMLEntities(cleanDesc);

    if (cleanDesc.length > 750) {
      cleanDesc = cleanDesc.slice(0, 747).replace(/\s+\S*$/, "") + "...";
    }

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

    // Thumbnail extraction
    const enclosureMatch = itemXml.match(/url="([^"]+\.(?:jpg|jpeg|png|webp)[^"]*)"/i);
    const thumbnail = enclosureMatch ? enclosureMatch[1] : null;

    events.push({
      source: "rss",
      category: defaultCategory,
      headline: decodeHTMLEntities(title.trim()),
      body: cleanDesc || null,
      url: link ? link.trim() : null,
      external_id: `rss:india_macro:${feedName}:${link ? link.trim() : title.trim()}`,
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

async function fetchIndiaNews(): Promise<RawEvent[]> {
  const allEvents: RawEvent[] = [];

  const fetchPromises = INDIA_MACRO_RSS_FEEDS.map(async (feed) => {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 6000);

      const res = await fetch(feed.url, {
        cache: "no-store",
        signal: controller.signal,
        headers: {
          "User-Agent": "Mozilla/5.0 (compatible; Nexovue/1.0; +https://nexovue.app)",
          Accept: "application/rss+xml, application/xml, text/xml, text/html, */*",
        },
      });

      clearTimeout(timeoutId);

      if (!res.ok) {
        console.warn(`[india-macro] RSS fetch failed for ${feed.name}: ${res.status}`);
        return [];
      }

      const xml = await res.text();
      const items = parseIndiaRSSItems(xml, feed.name, feed.defaultCategory);
      return items.slice(0, 10);
    } catch (err) {
      console.warn(
        `[india-macro] RSS error for ${feed.name}:`,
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
// Database Helpers
// ---------------------------------------------------------------------------

async function upsertEvents(events: RawEvent[]): Promise<{ inserted: number; skipped: number }> {
  if (events.length === 0) return { inserted: 0, skipped: 0 };

  const { data, error } = await supabaseAdmin
    .from("raw_events")
    .upsert(events, {
      onConflict: "source,external_id",
      ignoreDuplicates: false,
    })
    .select("id");

  if (error) {
    throw new Error(`Supabase upsert error: ${error.message}`);
  }

  const inserted = data?.length ?? 0;
  return { inserted, skipped: events.length - inserted };
}

async function upsertMacroSnapshots(snapshots: Record<string, unknown>[]): Promise<void> {
  if (snapshots.length === 0) return;

  const { error } = await supabaseAdmin
    .from("macro_snapshots")
    .upsert(snapshots, { onConflict: "indicator,period" });

  if (error) {
    console.error("[india-macro] Failed to upsert macro_snapshots:", error.message);
  }
}

// ---------------------------------------------------------------------------
// Route Handler
// ---------------------------------------------------------------------------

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

  // ── 1. Fetch India FRED Data (USD/INR, India CPI, RBI Repo Rate) ──
  try {
    const { events: fredEvents, snapshots } = await fetchIndiaFredData();
    if (fredEvents.length > 0) {
      const fredResult = await upsertEvents(fredEvents);
      await upsertMacroSnapshots(snapshots);
      results.india_fred = {
        series_fetched: fredEvents.length,
        snapshots_saved: snapshots.length,
        ...fredResult,
      };
    } else {
      results.india_fred = { message: "No FRED_API_KEY or no India data returned" };
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    errors.push(`india_fred: ${message}`);
    results.india_fred = { error: message };
  }

  // ── 2. Fetch India Macro News via RSS ──
  try {
    const newsEvents = await fetchIndiaNews();
    const newsResult = await upsertEvents(newsEvents);
    results.india_news = {
      feeds_queried: INDIA_MACRO_RSS_FEEDS.map((f) => f.name),
      articles_fetched: newsEvents.length,
      ...newsResult,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    errors.push(`india_news: ${message}`);
    results.india_news = { error: message };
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
