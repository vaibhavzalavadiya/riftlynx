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
// FRED API Config — Expanded Macro Series
// ---------------------------------------------------------------------------

const FRED_API_BASE = "https://api.stlouisfed.org/fred";

const MACRO_SERIES = [
  // US Macro Indicators
  { id: "DTWEXBGS", name: "US Dollar Index (Broad)", category: "macro", ticker: "DXY", unit: "index" },
  { id: "DGS10", name: "US 10-Year Treasury Yield", category: "macro", ticker: "US10Y", unit: "%" },
  { id: "DGS2", name: "US 2-Year Treasury Yield", category: "macro", ticker: "US2Y", unit: "%" },
  { id: "FEDFUNDS", name: "Fed Funds Rate", category: "macro", ticker: "FEDFUNDS", unit: "%" },
  { id: "CPIAUCSL", name: "US CPI (All Urban Consumers)", category: "macro", ticker: "CPI", unit: "index" },
  { id: "UNRATE", name: "US Unemployment Rate", category: "macro", ticker: "UNEMP", unit: "%" },
  { id: "VIXCLS", name: "CBOE Volatility Index (VIX)", category: "macro", ticker: "VIX", unit: "index" },
  { id: "SP500", name: "S&P 500 Index", category: "global_indices", ticker: "SPX", unit: "index" },
  { id: "NASDAQCOM", name: "NASDAQ Composite", category: "global_indices", ticker: "NASDAQ", unit: "index" },
  { id: "DJIA", name: "Dow Jones Industrial Average", category: "global_indices", ticker: "DJIA", unit: "index" },
  // Forex from FRED
  { id: "DEXUSEU", name: "EUR/USD Exchange Rate", category: "forex", ticker: "EURUSD", unit: "USD" },
  { id: "DEXJPUS", name: "USD/JPY Exchange Rate", category: "forex", ticker: "USDJPY", unit: "JPY" },
  { id: "DEXUSUK", name: "GBP/USD Exchange Rate", category: "forex", ticker: "GBPUSD", unit: "USD" },
  { id: "DEXINUS", name: "USD/INR Exchange Rate", category: "forex", ticker: "USDINR", unit: "INR" },
];

// ---------------------------------------------------------------------------
// Global Macro News RSS Feeds
// ---------------------------------------------------------------------------

const MACRO_RSS_FEEDS = [
  { url: "https://www.cnbc.com/id/20910258/device/rss/rss.html", name: "CNBC Economy", defaultCategory: "macro" },
  { url: "https://www.cnbc.com/id/10000664/device/rss/rss.html", name: "CNBC Finance", defaultCategory: "macro" },
  { url: "https://feeds.reuters.com/reuters/businessNews", name: "Reuters Business", defaultCategory: "macro" },
  { url: "https://www.ft.com/rss/home/us", name: "Financial Times", defaultCategory: "macro" },
  { url: "https://feeds.bloomberg.com/markets/news.rss", name: "Bloomberg Markets", defaultCategory: "macro" },
];

// ---------------------------------------------------------------------------
// FRED API Helpers
// ---------------------------------------------------------------------------

function getFredApiKey(): string | null {
  return process.env.FRED_API_KEY || null;
}

async function fetchFredSeries(seriesId: string, apiKey: string): Promise<{ value: number; date: string } | null> {
  try {
    const url = `${FRED_API_BASE}/series/observations?series_id=${seriesId}&api_key=${apiKey}&file_type=json&sort_order=desc&limit=2`;
    const res = await fetch(url, { cache: "no-store" });

    if (!res.ok) {
      console.warn(`[macro] FRED error for ${seriesId}: ${res.status}`);
      return null;
    }

    const data = await res.json();
    const obs = data.observations;
    if (!obs || obs.length === 0) return null;

    // Find the first observation with a valid value (skip "." entries)
    const current = obs.find((o: { value: string }) => o.value !== ".");
    if (!current) return null;

    return {
      value: parseFloat(current.value),
      date: current.date,
    };
  } catch (err) {
    console.warn(`[macro] FRED fetch error for ${seriesId}:`, err instanceof Error ? err.message : String(err));
    return null;
  }
}

// ---------------------------------------------------------------------------
// Macro Data Ingestion
// ---------------------------------------------------------------------------

async function fetchAllMacroData(): Promise<{ events: RawEvent[]; snapshots: Record<string, unknown>[] }> {
  const apiKey = getFredApiKey();
  if (!apiKey) {
    console.warn("[macro] No FRED_API_KEY. Skipping FRED macro data.");
    return { events: [], snapshots: [] };
  }

  const events: RawEvent[] = [];
  const snapshots: Record<string, unknown>[] = [];
  const now = new Date().toISOString();

  // Load previous snapshots for change detection
  const { data: prevSnaps } = await supabaseAdmin
    .from("macro_snapshots")
    .select("indicator, value, period")
    .in("indicator", MACRO_SERIES.map((s) => s.ticker));

  const prevMap = new Map<string, { value: number; period: string }>();
  if (prevSnaps) {
    for (const snap of prevSnaps) {
      const existing = prevMap.get(snap.indicator);
      // Keep the most recent one
      if (!existing || snap.period > existing.period) {
        prevMap.set(snap.indicator, { value: snap.value, period: snap.period });
      }
    }
  }

  for (const series of MACRO_SERIES) {
    const result = await fetchFredSeries(series.id, apiKey);
    if (!result) continue;

    const prev = prevMap.get(series.ticker);
    const changePct = prev ? ((result.value - prev.value) / Math.abs(prev.value)) * 100 : 0;

    // Upsert snapshot
    snapshots.push({
      indicator: series.ticker,
      name: series.name,
      value: result.value,
      prev_value: prev?.value ?? null,
      change_pct: parseFloat(changePct.toFixed(4)),
      unit: series.unit,
      period: result.date,
      source: "fred",
      category: series.category,
      updated_at: now,
    });

    // Determine thresholds by type
    let significantMove = false;
    let emoji = "📊";

    if (series.ticker === "VIX" && result.value > 25) {
      significantMove = true;
      emoji = "🔴";
    } else if (series.ticker === "VIX" && result.value > 20) {
      significantMove = true;
      emoji = "🟡";
    } else if (series.category === "forex" && Math.abs(changePct) >= 0.5) {
      significantMove = true;
      emoji = changePct > 0 ? "📈" : "📉";
    } else if (series.category === "global_indices" && Math.abs(changePct) >= 1.0) {
      significantMove = true;
      emoji = changePct > 0 ? "📈" : "📉";
    } else if (Math.abs(changePct) >= 2.0) {
      significantMove = true;
      emoji = changePct > 0 ? "📈" : "📉";
    }

    const changeStr = prev ? ` (${changePct >= 0 ? "+" : ""}${changePct.toFixed(2)}%)` : "";
    const valueStr = series.unit === "%" ? `${result.value.toFixed(2)}%` : result.value.toLocaleString("en-US", { maximumFractionDigits: 2 });

    // Always emit a baseline event for dashboarding
    events.push({
      source: "fred_api",
      category: series.category,
      headline: `${emoji} ${series.name}: ${valueStr}${changeStr}`,
      body: `${series.name} (${series.ticker}) latest reading: ${valueStr} as of ${result.date}.${prev ? ` Previous: ${series.unit === "%" ? prev.value.toFixed(2) + "%" : prev.value.toLocaleString("en-US", { maximumFractionDigits: 2 })}.` : ""}`,
      url: null,
      external_id: `fred:${series.id}:${result.date}`,
      meta: {
        event_type: significantMove ? "significant_move" : "macro_baseline",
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
// Macro News RSS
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

function parseMacroRSSItems(xml: string, feedName: string, defaultCategory: string): RawEvent[] {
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

    // Extract tags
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

    // Classify: detect forex/central-bank/index topics
    const fullText = `${title} ${cleanDesc}`.toLowerCase();
    let category = defaultCategory;
    if (fullText.includes("forex") || fullText.includes("exchange rate") || fullText.includes("dollar") || fullText.includes("currency") || fullText.includes("yen") || fullText.includes("euro")) {
      category = "forex";
    } else if (fullText.includes("s&p 500") || fullText.includes("nasdaq") || fullText.includes("dow jones") || fullText.includes("nikkei") || fullText.includes("ftse")) {
      category = "global_indices";
    } else if (fullText.includes("fed ") || fullText.includes("federal reserve") || fullText.includes("interest rate") || fullText.includes("inflation") || fullText.includes("gdp") || fullText.includes("unemployment") || fullText.includes("treasury")) {
      category = "macro";
    }

    events.push({
      source: "rss",
      category,
      headline: decodeHTMLEntities(title.trim()),
      body: cleanDesc || null,
      url: link ? link.trim() : null,
      external_id: `rss:macro:${feedName}:${link ? link.trim() : title.trim()}`,
      meta: {
        event_type: "news",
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

async function fetchMacroNews(): Promise<RawEvent[]> {
  const allEvents: RawEvent[] = [];

  for (const feed of MACRO_RSS_FEEDS) {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 10000);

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
        console.warn(`[macro] RSS fetch failed for ${feed.name}: ${res.status}`);
        continue;
      }

      const xml = await res.text();
      const items = parseMacroRSSItems(xml, feed.name, feed.defaultCategory);
      allEvents.push(...items.slice(0, 10));
    } catch (err) {
      console.warn(
        `[macro] RSS error for ${feed.name}:`,
        err instanceof Error ? err.message : String(err)
      );
    }
  }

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
      ignoreDuplicates: false, // Update baselines with fresh values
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
    console.error("[macro] Failed to upsert macro_snapshots:", error.message);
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

  // ── 1. Fetch FRED Macro Data (expanded) ──
  try {
    const { events: macroEvents, snapshots } = await fetchAllMacroData();
    if (macroEvents.length > 0) {
      const macroResult = await upsertEvents(macroEvents);
      await upsertMacroSnapshots(snapshots);
      results.fred_macro = {
        series_fetched: macroEvents.length,
        snapshots_saved: snapshots.length,
        ...macroResult,
      };
    } else {
      results.fred_macro = { message: "No FRED_API_KEY or no data returned" };
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    errors.push(`fred_macro: ${message}`);
    results.fred_macro = { error: message };
  }

  // ── 2. Fetch Global Macro News via RSS ──
  try {
    const newsEvents = await fetchMacroNews();
    const newsResult = await upsertEvents(newsEvents);
    results.macro_news = {
      feeds_queried: MACRO_RSS_FEEDS.map((f) => f.name),
      articles_fetched: newsEvents.length,
      ...newsResult,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    errors.push(`macro_news: ${message}`);
    results.macro_news = { error: message };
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
