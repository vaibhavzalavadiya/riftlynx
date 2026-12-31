import { NextRequest } from "next/server";
import { supabaseAdmin } from "@/lib/supabase";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface EIADataPoint {
  period: string;
  value: string | null;
  series: string;
  "series-description": string;
  product: string;
  "product-name": string;
  units: string;
  [key: string]: unknown;
}

interface EIAResponse {
  response: {
    total: string;
    data: EIADataPoint[];
  };
  warnings?: { warning: string; description: string }[];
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

const EIA_BASE = "https://api.eia.gov/v2";

/** Number of most-recent data points to fetch per request */
const FETCH_LENGTH = 10;

/** Real-time commodity & energy media news feeds */
const COMMODITY_RSS_FEEDS = [
  {
    url: "https://oilprice.com/rss/main",
    name: "OilPrice.com",
    defaultCategory: "crude_oil",
  },
  {
    url: "https://www.rigzone.com/news/rss/rigzone_latest.aspx",
    name: "Rigzone",
    defaultCategory: "crude_oil",
  },
  {
    url: "https://www.mining.com/feed/",
    name: "MINING.com",
    defaultCategory: "commodities",
  },
];

// ---------------------------------------------------------------------------
// EIA fetch helpers
// ---------------------------------------------------------------------------

async function fetchEIA(path: string, params: URLSearchParams): Promise<EIADataPoint[]> {
  const apiKey = process.env.EIA_API_KEY || "DEMO_KEY";
  params.set("api_key", apiKey);

  const url = `${EIA_BASE}${path}?${params.toString()}`;
  const res = await fetch(url, { cache: "no-store" });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`EIA API error (${res.status}): ${text}`);
  }

  const json: EIAResponse = await res.json();
  return json.response.data ?? [];
}

/**
 * Fetch crude oil spot prices (WTI + Brent).
 */
async function fetchCrudeOilPrices(): Promise<EIADataPoint[]> {
  const params = new URLSearchParams();
  params.set("frequency", "daily");
  params.append("data[0]", "value");
  params.append("facets[product][]", "EPCWTI");
  params.append("facets[product][]", "EPCBRENT");
  params.sort();
  params.append("sort[0][column]", "period");
  params.append("sort[0][direction]", "desc");
  params.set("offset", "0");
  params.set("length", String(FETCH_LENGTH));

  return fetchEIA("/petroleum/pri/spt/data/", params);
}

/**
 * Fetch natural gas futures prices (Henry Hub).
 */
async function fetchNaturalGasPrices(): Promise<EIADataPoint[]> {
  const params = new URLSearchParams();
  params.set("frequency", "daily");
  params.append("data[0]", "value");
  params.append("sort[0][column]", "period");
  params.append("sort[0][direction]", "desc");
  params.set("offset", "0");
  params.set("length", String(FETCH_LENGTH));

  return fetchEIA("/natural-gas/pri/fut/data/", params);
}

// ---------------------------------------------------------------------------
// EIA Transforms to raw_events rows
// ---------------------------------------------------------------------------

function crudeOilToEvents(data: EIADataPoint[]): RawEvent[] {
  return data
    .filter((d) => d.value !== null)
    .map((d) => {
      const price = parseFloat(d.value!);
      const productLabel = d["product-name"] || d.product;
      return {
        source: "eia",
        category: "crude_oil",
        headline: `${productLabel}: $${price.toFixed(2)}/bbl`,
        body: d["series-description"] || null,
        url: null,
        external_id: `${d.series}:${d.period}`,
        meta: {
          price,
          unit: d.units,
          series: d.series,
          product: d.product,
          product_name: d["product-name"],
        },
        published_at: `${d.period}T00:00:00Z`,
      };
    });
}

function naturalGasToEvents(data: EIADataPoint[]): RawEvent[] {
  return data
    .filter((d) => d.value !== null)
    .map((d) => {
      const price = parseFloat(d.value!);
      const productLabel = d["product-name"] || d.series || "Natural Gas";
      return {
        source: "eia",
        category: "natural_gas",
        headline: `${productLabel}: $${price.toFixed(2)}/MMBtu`,
        body: d["series-description"] || null,
        url: null,
        external_id: `${d.series}:${d.period}`,
        meta: {
          price,
          unit: d.units,
          series: d.series,
          product: d.product,
          product_name: d["product-name"],
        },
        published_at: `${d.period}T00:00:00Z`,
      };
    });
}

// ---------------------------------------------------------------------------
// Commodity Media RSS Parsing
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

function classifyCommodityCategory(title: string, desc: string, defaultCat: string): string {
  const full = `${title} ${desc}`.toLowerCase();
  if (full.includes("gas") || full.includes("lng") || full.includes("henry hub") || full.includes("methane")) {
    return "natural_gas";
  }
  if (
    full.includes("oil") ||
    full.includes("crude") ||
    full.includes("brent") ||
    full.includes("wti") ||
    full.includes("petroleum") ||
    full.includes("opec") ||
    full.includes("diesel") ||
    full.includes("gasoline") ||
    full.includes("refining")
  ) {
    return "crude_oil";
  }
  return defaultCat;
}

function parseCommodityRSS(xml: string, feedName: string, defaultCat: string): RawEvent[] {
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

    const category = classifyCommodityCategory(title, cleanDesc, defaultCat);

    events.push({
      source: "rss",
      category,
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

async function fetchCommodityNews(): Promise<RawEvent[]> {
  const allEvents: RawEvent[] = [];

  const fetchPromises = COMMODITY_RSS_FEEDS.map(async (feed) => {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 6000);

      const res = await fetch(feed.url, {
        cache: "no-store",
        signal: controller.signal,
        headers: {
          "User-Agent": "Riftlynx/1.0 (Commodities Intelligence Bot)",
          Accept: "application/rss+xml, application/xml, text/xml",
        },
      });

      clearTimeout(timeoutId);

      if (!res.ok) {
        console.warn(`Commodity RSS fetch failed for ${feed.name}: ${res.status}`);
        return [];
      }

      const xml = await res.text();
      const items = parseCommodityRSS(xml, feed.name, feed.defaultCategory);

      // Take up to 8 articles per outlet
      return items.slice(0, 8);
    } catch (err) {
      console.warn(
        `Commodity RSS error for ${feed.name}:`,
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

async function upsertEvents(events: RawEvent[]): Promise<{ inserted: number; skipped: number }> {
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

  // ── 1. Fetch crude oil prices ──────────────────────────────────────────
  try {
    const crudeData = await fetchCrudeOilPrices();
    const crudeEvents = crudeOilToEvents(crudeData);
    const crudeResult = await upsertEvents(crudeEvents);
    results.crude_oil = {
      fetched: crudeData.length,
      ...crudeResult,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    errors.push(`crude_oil: ${message}`);
    results.crude_oil = { error: message };
  }

  // ── 2. Fetch natural gas prices ────────────────────────────────────────
  try {
    const gasData = await fetchNaturalGasPrices();
    const gasEvents = naturalGasToEvents(gasData);
    const gasResult = await upsertEvents(gasEvents);
    results.natural_gas = {
      fetched: gasData.length,
      ...gasResult,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    errors.push(`natural_gas: ${message}`);
    results.natural_gas = { error: message };
  }

  // ── 3. Fetch Commodity Media News (OilPrice, Rigzone, Mining.com) ──────
  try {
    const newsEvents = await fetchCommodityNews();
    const newsResult = await upsertEvents(newsEvents);
    results.commodity_news = {
      articles_fetched: newsEvents.length,
      ...newsResult,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    errors.push(`commodity_news: ${message}`);
    results.commodity_news = { error: message };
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
