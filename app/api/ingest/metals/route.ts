import { NextRequest } from "next/server";
import { supabaseAdmin } from "@/lib/supabase";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface GoldAPIResponse {
  currency: string;
  currencySymbol: string;
  exchangeRate: number;
  name: string;
  price: number;
  symbol: string;
  updatedAt: string;
  updatedAtReadable: string;
}

interface MetalsSnapshot {
  symbol: string;
  name: string;
  price_usd: number;
  price_inr: number | null;
  prev_price_usd: number | null;
  change_pct: number;
  gold_silver_ratio: number | null;
  exchange_rate: number | null;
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

const GOLD_API_BASE = "https://api.gold-api.com";

/** Metals to track */
const TRACKED_METALS = ["XAU", "XAG"] as const;

/** Thresholds for detecting significant events */
const THRESHOLDS = {
  GOLD_PRICE_MOVE_PCT: 1.5,    // ±1.5% move (gold rarely moves >2%)
  SILVER_PRICE_MOVE_PCT: 2.5,  // ±2.5% move (silver is more volatile)
  GOLD_SILVER_RATIO_HIGH: 85,  // Historically high — silver undervalued
  GOLD_SILVER_RATIO_LOW: 65,   // Historically low — gold undervalued
};

/** Precious metals news RSS feeds (verified working) */
const METALS_RSS_FEEDS = [
  {
    url: "https://www.mining.com/commodity/gold/feed/",
    name: "Mining.com Gold",
    defaultCategory: "gold",
  },
  {
    url: "https://www.mining.com/commodity/silver/feed/",
    name: "Mining.com Silver",
    defaultCategory: "silver",
  },
  {
    url: "https://schiffgold.com/feed/",
    name: "SchiffGold",
    defaultCategory: "gold",
  },
  {
    url: "https://news.goldseek.com/newsRSS.xml",
    name: "GoldSeek",
    defaultCategory: "gold",
  },
  {
    url: "https://www.cnbc.com/id/20910258/device/rss/rss.html",
    name: "CNBC Economy",
    defaultCategory: "precious_metals",
  },
  // ── High-frequency feeds added to keep gold news fresh ──
  {
    url: "https://www.goodreturns.in/rss/feeds/gold-fb.xml",
    name: "GoodReturns Gold India",
    defaultCategory: "gold",
  },
  {
    url: "https://www.goodreturns.in/rss/feeds/silver-fb.xml",
    name: "GoodReturns Silver India",
    defaultCategory: "silver",
  },
  {
    url: "https://www.investing.com/rss/news_14.rss",
    name: "Investing.com Economy",
    defaultCategory: "precious_metals",
  },
  {
    url: "https://seekingalpha.com/market_currents.xml",
    name: "SeekingAlpha Market Wire",
    defaultCategory: "precious_metals",
  },
];

// ---------------------------------------------------------------------------
// Forex Currencies — real-time rates derived from Gold API exchange rates
// ---------------------------------------------------------------------------
const FOREX_CURRENCIES = ["EUR", "GBP", "JPY"] as const;

const FOREX_PAIRS: { currency: string; ticker: string; name: string; unit: string; invert: boolean }[] = [
  { currency: "EUR", ticker: "EURUSD", name: "EUR/USD Exchange Rate", unit: "USD", invert: true },
  { currency: "GBP", ticker: "GBPUSD", name: "GBP/USD Exchange Rate", unit: "USD", invert: true },
  { currency: "JPY", ticker: "USDJPY", name: "USD/JPY Exchange Rate", unit: "JPY", invert: false },
];

// ---------------------------------------------------------------------------
// Gold API: Fetch Prices
// ---------------------------------------------------------------------------

function getGoldApiKey(): string {
  const key = process.env.GOLD_API_KEY;
  if (!key) {
    throw new Error(
      "Missing GOLD_API_KEY environment variable. " +
      "Get a key at https://gold-api.com and add it to .env.local"
    );
  }
  return key;
}

async function fetchMetalPrice(
  symbol: string,
  currency: string = "USD"
): Promise<GoldAPIResponse> {
  const url = `${GOLD_API_BASE}/price/${symbol}/${currency}`;
  const res = await fetch(url, {
    cache: "no-store",
    headers: {
      "x-access-token": getGoldApiKey(),
      Accept: "application/json",
    },
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Gold API error (${res.status}) for ${symbol}/${currency}: ${text}`);
  }

  return res.json();
}

async function fetchAllMetalPrices(): Promise<{
  usdPrices: Map<string, GoldAPIResponse>;
  inrPrices: Map<string, GoldAPIResponse>;
  forexPrices: Map<string, GoldAPIResponse>;
}> {
  const usdPrices = new Map<string, GoldAPIResponse>();
  const inrPrices = new Map<string, GoldAPIResponse>();
  const forexPrices = new Map<string, GoldAPIResponse>();

  // Fetch USD prices for all metals
  const usdPromises = TRACKED_METALS.map(async (symbol) => {
    try {
      const data = await fetchMetalPrice(symbol, "USD");
      usdPrices.set(symbol, data);
    } catch (err) {
      console.warn(`Failed to fetch ${symbol}/USD:`, err instanceof Error ? err.message : String(err));
    }
  });

  // Fetch INR prices for all metals
  const inrPromises = TRACKED_METALS.map(async (symbol) => {
    try {
      const data = await fetchMetalPrice(symbol, "INR");
      inrPrices.set(symbol, data);
    } catch (err) {
      console.warn(`Failed to fetch ${symbol}/INR:`, err instanceof Error ? err.message : String(err));
    }
  });

  // Fetch XAU in forex currencies to derive real-time exchange rates
  const forexPromises = FOREX_CURRENCIES.map(async (currency) => {
    try {
      const data = await fetchMetalPrice("XAU", currency);
      forexPrices.set(currency, data);
    } catch (err) {
      console.warn(`Failed to fetch XAU/${currency} for forex:`, err instanceof Error ? err.message : String(err));
    }
  });

  await Promise.all([...usdPromises, ...inrPromises, ...forexPromises]);

  return { usdPrices, inrPrices, forexPrices };
}

// ---------------------------------------------------------------------------
// Snapshots: Load Previous + Upsert Current
// ---------------------------------------------------------------------------

async function loadPreviousSnapshots(): Promise<Map<string, MetalsSnapshot>> {
  const { data } = await supabaseAdmin
    .from("metals_snapshots")
    .select("*")
    .in("symbol", [...TRACKED_METALS]);

  const map = new Map<string, MetalsSnapshot>();
  if (data) {
    for (const row of data) {
      map.set(row.symbol, row as MetalsSnapshot);
    }
  }
  return map;
}

async function upsertSnapshots(
  usdPrices: Map<string, GoldAPIResponse>,
  inrPrices: Map<string, GoldAPIResponse>,
  prevSnapshots: Map<string, MetalsSnapshot>
): Promise<void> {
  const now = new Date().toISOString();

  // Calculate gold/silver ratio
  const goldUsd = usdPrices.get("XAU")?.price;
  const silverUsd = usdPrices.get("XAG")?.price;
  const gsRatio = goldUsd && silverUsd ? goldUsd / silverUsd : null;

  const rows = TRACKED_METALS.map((symbol) => {
    const usd = usdPrices.get(symbol);
    const inr = inrPrices.get(symbol);
    const prev = prevSnapshots.get(symbol);

    if (!usd) return null;

    const changePct = prev?.price_usd
      ? ((usd.price - prev.price_usd) / prev.price_usd) * 100
      : 0;

    return {
      symbol,
      name: usd.name,
      price_usd: usd.price,
      price_inr: inr?.price ?? null,
      prev_price_usd: prev?.price_usd ?? null,
      change_pct: changePct,
      gold_silver_ratio: symbol === "XAU" ? gsRatio : null,
      exchange_rate: inr?.exchangeRate ?? null,
      updated_at: now,
    };
  }).filter((row): row is NonNullable<typeof row> => row !== null);

  if (rows.length > 0) {
    const { error } = await supabaseAdmin
      .from("metals_snapshots")
      .upsert(rows, { onConflict: "symbol" });

    if (error) {
      console.error("Failed to upsert metals_snapshots:", error.message);
    }
  }
}

// ---------------------------------------------------------------------------
// Smart Event Detection
// ---------------------------------------------------------------------------

function detectMetalEvents(
  usdPrices: Map<string, GoldAPIResponse>,
  inrPrices: Map<string, GoldAPIResponse>,
  prevSnapshots: Map<string, MetalsSnapshot>
): RawEvent[] {
  const events: RawEvent[] = [];
  const now = new Date().toISOString();
  const dateKey = now.split("T")[0];

  const goldUsd = usdPrices.get("XAU")?.price;
  const silverUsd = usdPrices.get("XAG")?.price;
  const gsRatio = goldUsd && silverUsd ? goldUsd / silverUsd : null;

  for (const symbol of TRACKED_METALS) {
    const usd = usdPrices.get(symbol);
    const inr = inrPrices.get(symbol);
    if (!usd) continue;

    const prev = prevSnapshots.get(symbol);
    const metalName = usd.name; // "Gold" or "Silver"
    const category = symbol === "XAU" ? "gold" : "silver";
    const ticker = symbol === "XAU" ? "GOLD" : "SILVER";
    const unit = "oz";

    const changePct = prev?.price_usd
      ? ((usd.price - prev.price_usd) / prev.price_usd) * 100
      : 0;

    const baseMeta = {
      symbol,
      ticker,
      price_usd: usd.price,
      price_inr: inr?.price ?? null,
      exchange_rate: inr?.exchangeRate ?? null,
      change_pct: changePct,
      prev_price_usd: prev?.price_usd ?? null,
      gold_silver_ratio: gsRatio,
      updated_at: usd.updatedAt,
    };

    const threshold =
      symbol === "XAU"
        ? THRESHOLDS.GOLD_PRICE_MOVE_PCT
        : THRESHOLDS.SILVER_PRICE_MOVE_PCT;

    // ── Price Breakout / Crash ──
    if (prev && Math.abs(changePct) >= threshold) {
      const direction = changePct > 0 ? "Rally" : "Drop";
      const emoji = changePct > 0 ? "📈" : "📉";
      const changeStr = changePct > 0 ? `+${changePct.toFixed(2)}%` : `${changePct.toFixed(2)}%`;
      const inrStr = inr ? ` | ₹${Math.round(inr.price).toLocaleString()}/${unit}` : "";

      events.push({
        source: "gold_api",
        category,
        headline: `${emoji} ${metalName} Price ${direction}: ${changeStr} ($${usd.price.toFixed(2)}/${unit})`,
        body: `${metalName} moved from $${prev.price_usd?.toFixed(2)} to $${usd.price.toFixed(2)} per troy ounce${inrStr}. ${gsRatio ? `Gold/Silver Ratio: ${gsRatio.toFixed(1)}` : ""}`,
        url: null,
        external_id: `gold_api:price_move:${symbol}:${dateKey}`,
        meta: { ...baseMeta, event_type: "price_move", direction },
        published_at: now,
      });
    }

    // ── Always emit a fresh price snapshot ──
    // Use 5-minute window key so each VPS runner cycle produces a fresh event
    const _d = new Date(now);
    const _m5 = Math.floor(_d.getMinutes() / 5) * 5;
    const cycleKey = now.slice(0, 14) + String(_m5).padStart(2, "0");
    const inrStr = inr ? ` | ₹${Math.round(inr.price).toLocaleString()}/${unit}` : "";
    const changeStr = changePct !== 0
      ? ` (${changePct >= 0 ? "+" : ""}${changePct.toFixed(2)}%)`
      : "";

    events.push({
      source: "gold_api",
      category,
      headline: `🥇 ${metalName} Baseline: $${usd.price.toFixed(2)}/${unit}${inrStr}`,
      body: `${metalName} spot price captured${changeStr}. ${gsRatio ? `Gold/Silver Ratio: ${gsRatio.toFixed(1)}` : ""}`,
      url: null,
      external_id: `gold_api:baseline:${symbol}:${cycleKey}`,
      meta: { ...baseMeta, event_type: "baseline" },
      published_at: now,
    });
  }

  // ── Gold/Silver Ratio Extreme ──
  if (gsRatio !== null) {
    if (gsRatio >= THRESHOLDS.GOLD_SILVER_RATIO_HIGH) {
      events.push({
        source: "gold_api",
        category: "precious_metals",
        headline: `⚠️ Gold/Silver Ratio Extreme High: ${gsRatio.toFixed(1)} — Silver undervalued relative to Gold`,
        body: `The Gold/Silver ratio is at ${gsRatio.toFixed(1)}, above the ${THRESHOLDS.GOLD_SILVER_RATIO_HIGH} threshold. Historically, ratios this high tend to mean-revert. Gold: $${goldUsd?.toFixed(2)}/oz, Silver: $${silverUsd?.toFixed(2)}/oz.`,
        url: null,
        external_id: `gold_api:gs_ratio_high:${dateKey}`,
        meta: {
          event_type: "ratio_extreme",
          gold_silver_ratio: gsRatio,
          direction: "high",
          gold_price: goldUsd,
          silver_price: silverUsd,
        },
        published_at: now,
      });
    } else if (gsRatio <= THRESHOLDS.GOLD_SILVER_RATIO_LOW) {
      events.push({
        source: "gold_api",
        category: "precious_metals",
        headline: `⚠️ Gold/Silver Ratio Extreme Low: ${gsRatio.toFixed(1)} — Gold undervalued relative to Silver`,
        body: `The Gold/Silver ratio is at ${gsRatio.toFixed(1)}, below the ${THRESHOLDS.GOLD_SILVER_RATIO_LOW} threshold. Gold: $${goldUsd?.toFixed(2)}/oz, Silver: $${silverUsd?.toFixed(2)}/oz.`,
        url: null,
        external_id: `gold_api:gs_ratio_low:${dateKey}`,
        meta: {
          event_type: "ratio_extreme",
          gold_silver_ratio: gsRatio,
          direction: "low",
          gold_price: goldUsd,
          silver_price: silverUsd,
        },
        published_at: now,
      });
    }
  }

  return events;
}

// ---------------------------------------------------------------------------
// RSS News Fetching for Precious Metals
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
    .replace(/&nbsp;/g, " ");
}

function classifyMetalsCategory(title: string, desc: string, defaultCat: string): string {
  const full = `${title} ${desc}`.toLowerCase();
  if (full.includes("silver") || full.includes("xag") || full.includes("slv")) {
    return "silver";
  }
  if (
    full.includes("gold") ||
    full.includes("xau") ||
    full.includes("bullion") ||
    full.includes("gld") ||
    full.includes("precious metal")
  ) {
    return "gold";
  }
  if (full.includes("platinum") || full.includes("palladium")) {
    return "precious_metals";
  }
  return defaultCat;
}

function parseMetalsRSS(xml: string, feedName: string, defaultCat: string): RawEvent[] {
  const events: RawEvent[] = [];
  const itemRegex = /<item[\s>]([\s\S]*?)<\/item>/gi;
  let match;

  while ((match = itemRegex.exec(xml)) !== null) {
    const itemXml = match[1];

    const title = extractTag(itemXml, "title");
    const link = extractTag(itemXml, "link");
    const pubDate = extractTag(itemXml, "pubDate");
    const creator =
      extractTag(itemXml, "dc:creator") || extractTag(itemXml, "author");

    const rawContent =
      extractTag(itemXml, "content:encoded") ||
      extractTag(itemXml, "description") ||
      "";

    if (!title || title === "[Removed]") continue;

    let cleanDesc = rawContent
      .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, "")
      .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, "")
      .replace(/<[^>]*>/g, " ")
      .replace(/The post .* appeared first on .*/gi, "")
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

    const decodedTitle = decodeHTMLEntities(title.trim());
    const category = classifyMetalsCategory(decodedTitle, cleanDesc, defaultCat);

    events.push({
      source: "rss",
      category,
      headline: decodedTitle,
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

async function fetchMetalsNews(): Promise<RawEvent[]> {
  const allEvents: RawEvent[] = [];

  // General-purpose feeds need keyword filtering to keep only gold/commodity relevant articles
  const GENERAL_FEED_NAMES = ["Investing.com Economy", "SeekingAlpha Market Wire"];
  const COMMODITY_KEYWORDS = [
    "gold", "silver", "precious metal", "bullion", "commodity", "commodities",
    "mining", "xau", "xag", "platinum", "palladium", "copper",
    "oil", "crude", "treasury", "fed", "interest rate", "inflation",
    "central bank", "reserve", "safe haven", "hedge", "metals",
  ];

  for (const feed of METALS_RSS_FEEDS) {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 15000);

      const res = await fetch(feed.url, {
        cache: "no-store",
        signal: controller.signal,
        headers: {
          "User-Agent": "Mozilla/5.0 (compatible; Nexovue/1.0; +https://Nexovue.app)",
          Accept: "application/rss+xml, application/xml, text/xml, text/html, */*",
        },
      });

      clearTimeout(timeoutId);

      if (!res.ok) {
        console.warn(`Metals RSS fetch failed for ${feed.name}: ${res.status}`);
        continue;
      }

      const xml = await res.text();
      console.log(`[Metals RSS] ${feed.name}: fetched ${xml.length} bytes, has <item>: ${xml.includes("<item")}`);
      let items = parseMetalsRSS(xml, feed.name, feed.defaultCategory);
      console.log(`[Metals RSS] ${feed.name}: parsed ${items.length} items`);

      // For general feeds, filter to only commodity-relevant articles
      if (GENERAL_FEED_NAMES.includes(feed.name)) {
        items = items.filter((item) => {
          const text = `${item.headline} ${item.body || ""}`.toLowerCase();
          return COMMODITY_KEYWORDS.some((kw) => text.includes(kw));
        });
        console.log(`[Metals RSS] ${feed.name}: ${items.length} items after keyword filter`);
      }

      // Take up to 10 articles per outlet
      allEvents.push(...items.slice(0, 10));
    } catch (err) {
      console.warn(
        `Metals RSS error for ${feed.name}:`,
        err instanceof Error ? err.message : String(err)
      );
    }
  }

  return allEvents;
}

// ---------------------------------------------------------------------------
// Real-time Forex from Gold API Exchange Rates
// ---------------------------------------------------------------------------

function generateForexEvents(
  forexPrices: Map<string, GoldAPIResponse>,
  inrPrices: Map<string, GoldAPIResponse>,
  prevForex: Map<string, number>
): { events: RawEvent[]; snapshots: Record<string, unknown>[] } {
  const events: RawEvent[] = [];
  const snapshots: Record<string, unknown>[] = [];
  const now = new Date().toISOString();
  const d = new Date(now);
  const m5 = Math.floor(d.getMinutes() / 5) * 5;
  const cycleKey = now.slice(0, 14) + String(m5).padStart(2, "0");
  const dateKey = now.slice(0, 10);

  // Derive forex rates from Gold API exchange rates
  for (const pair of FOREX_PAIRS) {
    const data = forexPrices.get(pair.currency);
    if (!data?.exchangeRate) continue;

    // exchangeRate = USD-to-target. For EUR/GBP we invert to get target/USD
    const rate = pair.invert
      ? parseFloat((1 / data.exchangeRate).toFixed(6))
      : parseFloat(data.exchangeRate.toFixed(4));
    const prev = prevForex.get(pair.ticker);
    const changePct = prev ? ((rate - prev) / Math.abs(prev)) * 100 : 0;
    const displayRate = pair.ticker === "USDJPY" ? rate.toFixed(2) : rate.toFixed(4);

    events.push({
      source: "gold_api",
      category: "forex",
      headline: `💱 ${pair.name}: ${displayRate}`,
      body: `${pair.name}: ${displayRate}${prev ? ` | Change: ${changePct >= 0 ? "+" : ""}${changePct.toFixed(2)}%` : ""}`,
      url: null,
      external_id: `gold_api:forex:${pair.ticker}:${cycleKey}`,
      meta: { event_type: "forex_baseline", ticker: pair.ticker, value: rate, change_pct: parseFloat(changePct.toFixed(4)) },
      published_at: now,
    });

    snapshots.push({
      indicator: pair.ticker,
      name: pair.name,
      value: rate,
      prev_value: prev ?? null,
      change_pct: parseFloat(changePct.toFixed(4)),
      unit: pair.unit,
      period: dateKey,
      source: "gold_api",
      category: "forex",
      updated_at: now,
    });
  }

  // USD/INR from the XAU/INR fetch
  const inrData = inrPrices.get("XAU");
  if (inrData?.exchangeRate) {
    const rate = parseFloat(inrData.exchangeRate.toFixed(4));
    const prev = prevForex.get("USDINR");
    const changePct = prev ? ((rate - prev) / Math.abs(prev)) * 100 : 0;

    events.push({
      source: "gold_api",
      category: "forex",
      headline: `💱 USD/INR: ₹${rate.toFixed(2)}`,
      body: `USD/INR: ₹${rate.toFixed(2)}${prev ? ` | Change: ${changePct >= 0 ? "+" : ""}${changePct.toFixed(2)}%` : ""}`,
      url: null,
      external_id: `gold_api:forex:USDINR:${cycleKey}`,
      meta: { event_type: "forex_baseline", ticker: "USDINR", value: rate, change_pct: parseFloat(changePct.toFixed(4)) },
      published_at: now,
    });

    snapshots.push({
      indicator: "USDINR",
      name: "USD/INR Exchange Rate",
      value: rate,
      prev_value: prev ?? null,
      change_pct: parseFloat(changePct.toFixed(4)),
      unit: "INR",
      period: dateKey,
      source: "gold_api",
      category: "forex",
      updated_at: now,
    });
  }

  return { events, snapshots };
}

function generateMetalMacroSnapshots(
  usdPrices: Map<string, GoldAPIResponse>,
  prevValues: Map<string, number>
): Record<string, unknown>[] {
  const snapshots: Record<string, unknown>[] = [];
  const now = new Date().toISOString();
  const dateKey = now.slice(0, 10);

  const goldUsd = usdPrices.get("XAU");
  const silverUsd = usdPrices.get("XAG");

  if (goldUsd) {
    const prev = prevValues.get("GOLD");
    const changePct = prev ? ((goldUsd.price - prev) / Math.abs(prev)) * 100 : 0;
    snapshots.push({
      indicator: "GOLD",
      name: "Gold Spot (XAU/USD)",
      value: goldUsd.price,
      prev_value: prev ?? null,
      change_pct: parseFloat(changePct.toFixed(4)),
      unit: "USD/oz",
      period: dateKey,
      source: "gold_api",
      category: "gold",
      updated_at: now,
    });
  }

  if (silverUsd) {
    const prev = prevValues.get("SILVER");
    const changePct = prev ? ((silverUsd.price - prev) / Math.abs(prev)) * 100 : 0;
    snapshots.push({
      indicator: "SILVER",
      name: "Silver Spot (XAG/USD)",
      value: silverUsd.price,
      prev_value: prev ?? null,
      change_pct: parseFloat(changePct.toFixed(4)),
      unit: "USD/oz",
      period: dateKey,
      source: "gold_api",
      category: "silver",
      updated_at: now,
    });
  }

  return snapshots;
}

async function upsertMacroSnapshots(snapshots: Record<string, unknown>[]): Promise<void> {
  if (snapshots.length === 0) return;
  const { error } = await supabaseAdmin
    .from("macro_snapshots")
    .upsert(snapshots, { onConflict: "indicator,period" });
  if (error) {
    console.error("[metals] Failed to upsert macro_snapshots:", error.message);
  }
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

  // Use ignoreDuplicates: false so gold/silver baseline events get UPDATED
  // with fresh prices within the same hourly window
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

// ---------------------------------------------------------------------------
// Route handler
// ---------------------------------------------------------------------------

export const dynamic = "force-dynamic";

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

  // ── 1. Fetch Metal Prices + Forex from gold-api.com ──
  let usdPrices = new Map<string, GoldAPIResponse>();
  let inrPrices = new Map<string, GoldAPIResponse>();
  let forexPrices = new Map<string, GoldAPIResponse>();

  try {
    const prices = await fetchAllMetalPrices();
    usdPrices = prices.usdPrices;
    inrPrices = prices.inrPrices;
    forexPrices = prices.forexPrices;

    const prevSnapshots = await loadPreviousSnapshots();
    const metalEvents = detectMetalEvents(usdPrices, inrPrices, prevSnapshots);

    // Save current state for next comparison
    await upsertSnapshots(usdPrices, inrPrices, prevSnapshots);

    // Insert significant events
    const priceResult = await upsertEvents(metalEvents);

    const goldUsd = usdPrices.get("XAU");
    const silverUsd = usdPrices.get("XAG");
    const goldInr = inrPrices.get("XAU");

    results.metal_prices = {
      gold_usd: goldUsd?.price ?? null,
      silver_usd: silverUsd?.price ?? null,
      gold_inr: goldInr?.price ?? null,
      gold_silver_ratio:
        goldUsd && silverUsd ? +(goldUsd.price / silverUsd.price).toFixed(2) : null,
      events_detected: metalEvents.length,
      event_types: metalEvents.map(
        (e) => (e.meta as Record<string, unknown>).event_type
      ),
      ...priceResult,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    errors.push(`metal_prices: ${message}`);
    results.metal_prices = { error: message };
  }

  // ── 2. Fetch Precious Metals News via RSS ──
  try {
    const newsEvents = await fetchMetalsNews();
    const newsResult = await upsertEvents(newsEvents);
    results.metals_news = {
      articles_fetched: newsEvents.length,
      feeds_queried: METALS_RSS_FEEDS.map((f) => f.name),
      ...newsResult,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    errors.push(`metals_news: ${message}`);
    results.metals_news = { error: message };
  }

  // ── 3. Real-time Forex + Metal Ticker Snapshots ──
  try {
    // Load previous values for change % calculation
    const forexTickers = FOREX_PAIRS.map(p => p.ticker).concat(["USDINR", "GOLD", "SILVER"]);
    const { data: prevForexSnaps } = await supabaseAdmin
      .from("macro_snapshots")
      .select("indicator, value")
      .in("indicator", forexTickers)
      .order("updated_at", { ascending: false });

    const prevForexMap = new Map<string, number>();
    if (prevForexSnaps) {
      for (const snap of prevForexSnaps) {
        if (!prevForexMap.has(snap.indicator)) {
          prevForexMap.set(snap.indicator, snap.value);
        }
      }
    }

    const { events: forexEvents, snapshots: forexSnapshots } = generateForexEvents(
      forexPrices, inrPrices, prevForexMap
    );
    const metalSnapshots = generateMetalMacroSnapshots(usdPrices, prevForexMap);

    const allSnapshots = [...forexSnapshots, ...metalSnapshots];
    if (allSnapshots.length > 0) {
      await upsertMacroSnapshots(allSnapshots);
    }
    if (forexEvents.length > 0) {
      await upsertEvents(forexEvents);
    }

    results.forex_tickers = {
      forex_pairs: forexSnapshots.length,
      metal_tickers: metalSnapshots.length,
      forex_events: forexEvents.length,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    errors.push(`forex_tickers: ${message}`);
    results.forex_tickers = { error: message };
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
