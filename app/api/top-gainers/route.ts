import { supabaseAdmin } from "@/lib/supabase";

export const dynamic = "force-dynamic";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface NSEGainerItem {
  symbol: string;
  series: string;
  open_price: number;
  high_price: number;
  low_price: number;
  ltp: number;        // Last Traded Price
  prev_price: number; // Previous close
  net_price: number;  // % change
  trade_quantity: number;
  turnover: number;
  perChange: number;  // % change (same as net_price)
  ca_ex_dt: string;
  ca_purpose: string;
}

interface NSEResponse {
  NIFTY?: { data: NSEGainerItem[]; timestamp: string };
  BANKNIFTY?: { data: NSEGainerItem[]; timestamp: string };
  NIFTYNEXT50?: { data: NSEGainerItem[]; timestamp: string };
  allSec?: { data: NSEGainerItem[]; timestamp: string };
  FOSec?: { data: NSEGainerItem[]; timestamp: string };
  [key: string]: unknown;
}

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
// NSE India API — Fetch Real Top Gainers
// ---------------------------------------------------------------------------

const NSE_BASE = "https://www.nseindia.com";
const NSE_GAINERS_URL = `${NSE_BASE}/api/live-analysis-variations?index=gainers`;

const NSE_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  Accept: "application/json, text/plain, */*",
  "Accept-Language": "en-US,en;q=0.9",
  "Accept-Encoding": "gzip, deflate, br",
  Referer: "https://www.nseindia.com/market-data/top-gainers-losers",
  Connection: "keep-alive",
};

/**
 * Step 1: Hit NSE homepage to get session cookies.
 * Step 2: Use those cookies to fetch the gainers API.
 */
async function fetchNSETopGainers(): Promise<{
  all_gainers: NSEGainerItem[];
  fo_gainers: NSEGainerItem[];
  timestamp: string;
} | null> {
  try {
    // Step 1: Get cookies from NSE homepage
    const homeRes = await fetch(NSE_BASE, {
      headers: NSE_HEADERS,
      cache: "no-store",
      redirect: "follow",
    });

    if (!homeRes.ok) {
      console.error(`[top-gainers] NSE homepage returned ${homeRes.status}`);
      return null;
    }

    // Extract Set-Cookie headers
    const setCookieHeaders = homeRes.headers.getSetCookie?.() || [];
    const cookies = setCookieHeaders
      .map((c) => c.split(";")[0]) // Take just the cookie name=value part
      .join("; ");

    if (!cookies) {
      console.warn("[top-gainers] No cookies received from NSE homepage");
    }

    // Step 2: Fetch actual top gainers with cookies
    const gainersRes = await fetch(NSE_GAINERS_URL, {
      headers: {
        ...NSE_HEADERS,
        Cookie: cookies,
      },
      cache: "no-store",
    });

    if (!gainersRes.ok) {
      console.error(
        `[top-gainers] NSE gainers API returned ${gainersRes.status}`
      );
      return null;
    }

    const data: NSEResponse = await gainersRes.json();

    let allGainersData: NSEGainerItem[] = [];
    let foGainersData: NSEGainerItem[] = [];
    let timestamp = new Date().toISOString();
    
    if (data.allSec?.data) {
      allGainersData = [...data.allSec.data];
      timestamp = data.allSec.timestamp || timestamp;
    }
    
    if (data.FOSec?.data) {
      foGainersData = [...data.FOSec.data];
      timestamp = data.FOSec.timestamp || timestamp;
    }
    
    // Sort by percentage change descending
    allGainersData.sort((a, b) => b.perChange - a.perChange);
    foGainersData.sort((a, b) => b.perChange - a.perChange);

    return {
      all_gainers: allGainersData,
      fo_gainers: foGainersData,
      timestamp: timestamp,
    };
  } catch (err) {
    console.error(
      "[top-gainers] NSE fetch error:",
      err instanceof Error ? err.message : String(err)
    );
    return null;
  }
}

// ---------------------------------------------------------------------------
// Fallback: Existing Supabase/Upstox approach
// ---------------------------------------------------------------------------

async function fetchGainersFromSupabase(): Promise<GainerStock[]> {
  const { data: priceEvents, error } = await supabaseAdmin
    .from("raw_events")
    .select(`
      id, headline, body, meta, published_at,
      enriched_events (sentiment_score, summary, tickers)
    `)
    .eq("category", "equities_india")
    .eq("source", "upstox")
    .order("published_at", { ascending: false })
    .limit(500);

  if (error) {
    console.error("[top-gainers] Supabase fallback error:", error.message);
    return [];
  }

  const stockMap = new Map<string, GainerStock>();

  for (const evt of priceEvents || []) {
    const meta = evt.meta as Record<string, unknown>;
    const eventType = meta?.event_type as string;
    if (
      !eventType ||
      !["price_move", "big_mover", "baseline"].includes(eventType)
    )
      continue;

    const symbol = (meta?.symbol as string) || "";
    const changePct = meta?.change_pct as number;
    if (changePct === undefined || changePct === null) continue;
    if (changePct <= 0) continue;

    const existing = stockMap.get(symbol);
    if (existing && existing.change_pct >= changePct) continue;

    const ohlc = meta?.ohlc as Record<string, number> | undefined;

    stockMap.set(symbol, {
      symbol,
      name: symbol,
      last_price: (meta?.last_price as number) || 0,
      prev_close: (meta?.prev_close as number) || 0,
      change_pct: changePct,
      volume: (meta?.volume as number) || 0,
      high: ohlc?.high || null,
      low: ohlc?.low || null,
      open: ohlc?.open || null,
      event_type: eventType,
      published_at: evt.published_at,
      related_news: [],
    });
  }

  return Array.from(stockMap.values())
    .sort((a, b) => b.change_pct - a.change_pct)
    .slice(0, 10);
}

// ---------------------------------------------------------------------------
// News Matching — attach related news to each gainer
// ---------------------------------------------------------------------------

async function attachRelatedNews(gainers: GainerStock[]): Promise<void> {
  if (gainers.length === 0) return;

  const { data: newsEvents, error } = await supabaseAdmin
    .from("raw_events")
    .select(`
      id, headline, body, url, source, meta, published_at,
      enriched_events (sentiment_score, summary)
    `)
    .in("category", ["equities_india", "equities"])
    .order("published_at", { ascending: false })
    .limit(500);

  if (error || !newsEvents) return;

  for (const gainer of gainers) {
    const sym = gainer.symbol.toLowerCase();
    const name = gainer.name.toLowerCase();

    const keywords = [sym];
    if (name !== sym) keywords.push(name);

    // Add common aliases
    const aliases: Record<string, string[]> = {
      hdfclife: ["hdfc life", "hdfc life insurance"],
      powergrid: ["power grid", "powergrid corporation"],
      bhartiartl: ["bharti airtel", "airtel"],
      hdfcbank: ["hdfc bank"],
      icicibank: ["icici bank"],
      sbin: ["sbi", "state bank of india"],
      sunpharma: ["sun pharma", "sun pharmaceutical"],
      hindunilvr: ["hul", "hindustan unilever"],
      maruti: ["maruti suzuki"],
      lt: ["larsen", "l&t", "larsen & toubro"],
      kotakbank: ["kotak mahindra", "kotak bank"],
      axisbank: ["axis bank"],
      reliance: ["reliance", "ril", "jio"],
      tcs: ["tata consultancy", "tcs"],
      infy: ["infosys"],
      itc: ["itc"],
      wipro: ["wipro"],
      ongc: ["ongc", "oil and natural gas"],
      ntpc: ["ntpc"],
      tatamotors: ["tata motors"],
      tatasteel: ["tata steel"],
      bajfinance: ["bajaj finance"],
      bajaj_auto: ["bajaj auto"],
      asianpaint: ["asian paints"],
      nestleind: ["nestle india"],
      ultracemco: ["ultratech cement"],
      titan: ["titan"],
      techm: ["tech mahindra"],
      hcltech: ["hcl tech", "hcl technologies"],
      adanient: ["adani enterprises", "adani"],
      adaniports: ["adani ports"],
      coalindia: ["coal india"],
      drreddy: ["dr reddy", "dr. reddy"],
      cipla: ["cipla"],
      eichermot: ["eicher motors", "royal enfield"],
      heromotoco: ["hero motocorp", "hero"],
      divislab: ["divi's", "divis lab"],
      grasim: ["grasim"],
      indusindbk: ["indusind bank"],
      bpcl: ["bpcl", "bharat petroleum"],
      jswsteel: ["jsw steel"],
      shriramfin: ["shriram finance"],
      trent: ["trent"],
      apollohosp: ["apollo hospitals"],
      sbilife: ["sbi life"],
    };

    const sym_lower = sym.toLowerCase();
    if (aliases[sym_lower]) {
      keywords.push(...aliases[sym_lower]);
    }

    const matched = newsEvents.filter((n) => {
      const headline = (n.headline || "").toLowerCase();
      const body = (n.body || "").toLowerCase();
      const text = `${headline} ${body}`;
      return keywords.some((kw) => text.includes(kw));
    });

    gainer.related_news = matched.slice(0, 5).map((n) => {
      const meta = n.meta as Record<string, unknown>;
      const enrichment = Array.isArray(n.enriched_events)
        ? n.enriched_events[0]
        : null;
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

  // Fallback to Google News RSS for stocks with 0 news
  const gainersWithoutNews = gainers.filter(g => g.related_news.length === 0);
  
  if (gainersWithoutNews.length > 0) {
    await Promise.all(
      gainersWithoutNews.map(async (gainer) => {
        try {
          const query = encodeURIComponent(`${gainer.name} stock news india`);
          const url = `https://news.google.com/rss/search?q=${query}&hl=en-IN&gl=IN&ceid=IN:en`;
          const res = await fetch(url, { cache: "no-store", next: { revalidate: 600 } });
          
          if (!res.ok) return;
          const xml = await res.text();
          
          const itemRegex = /<item>([\s\S]*?)<\/item>/gi;
          let match;
          const newsItems = [];
          
          while ((match = itemRegex.exec(xml)) !== null && newsItems.length < 2) {
            const itemXml = match[1];
            
            const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(itemXml);
            const linkMatch = /<link[^>]*>([\s\S]*?)<\/link>/i.exec(itemXml);
            const pubDateMatch = /<pubDate[^>]*>([\s\S]*?)<\/pubDate>/i.exec(itemXml);
            const sourceMatch = /<source[^>]*>([\s\S]*?)<\/source>/i.exec(itemXml);
            
            if (titleMatch && linkMatch) {
              newsItems.push({
                headline: titleMatch[1]
                  .replace(/<!\[CDATA\[(.*?)\]\]>/g, '$1')
                  .replace(/&amp;/g, '&')
                  .replace(/&quot;/g, '"')
                  .replace(/&#39;/g, "'"),
                body: "", // Google RSS doesn't provide a good plain body
                url: linkMatch[1],
                source: "google_news",
                feed_name: sourceMatch ? sourceMatch[1].replace(/<!\[CDATA\[(.*?)\]\]>/g, '$1') : "Google News",
                published_at: pubDateMatch ? new Date(pubDateMatch[1]).toISOString() : new Date().toISOString(),
                sentiment_score: null,
              });
            }
          }
          
          if (newsItems.length > 0) {
            gainer.related_news = newsItems;
          }
        } catch (e) {
          console.error(`[top-gainers] Google News fallback failed for ${gainer.name}`, e);
        }
      })
    );
  }
}

// ---------------------------------------------------------------------------
// Handler
// ---------------------------------------------------------------------------

export async function GET() {
  const start = Date.now();

  try {
    let allGainers: GainerStock[] = [];
    let foGainers: GainerStock[] = [];
    let dataSource = "unknown";
    let nseTimestamp = "";

    // Primary: Fetch real top gainers from NSE India
    const nseData = await fetchNSETopGainers();

    if (nseData && (nseData.all_gainers.length > 0 || nseData.fo_gainers.length > 0)) {
      dataSource = "nse_live";
      nseTimestamp = nseData.timestamp;

      // Convert NSE data to our GainerStock format
      allGainers = nseData.all_gainers
        .filter((g) => g.perChange > 0) // Only gainers
        .slice(0, 10)
        .map((g) => ({
          symbol: g.symbol,
          name: g.symbol,
          last_price: g.ltp,
          prev_close: g.prev_price,
          change_pct: parseFloat(g.perChange.toFixed(2)),
          volume: g.trade_quantity,
          high: g.high_price,
          low: g.low_price,
          open: g.open_price,
          event_type: g.perChange >= 3 ? "big_mover" : "price_move",
          published_at: new Date().toISOString(),
          related_news: [],
        }));

      foGainers = nseData.fo_gainers
        .filter((g) => g.perChange > 0) // Only gainers
        .slice(0, 10)
        .map((g) => ({
          symbol: g.symbol,
          name: g.symbol,
          last_price: g.ltp,
          prev_close: g.prev_price,
          change_pct: parseFloat(g.perChange.toFixed(2)),
          volume: g.trade_quantity,
          high: g.high_price,
          low: g.low_price,
          open: g.open_price,
          event_type: g.perChange >= 3 ? "big_mover" : "price_move",
          published_at: new Date().toISOString(),
          related_news: [],
        }));
    }

    // Fallback: Use existing Supabase/Upstox data
    if (allGainers.length === 0 && foGainers.length === 0) {
      console.warn(
        "[top-gainers] NSE API unavailable, falling back to Supabase"
      );
      dataSource = "supabase_fallback";
      const fallbackData = await fetchGainersFromSupabase();
      allGainers = fallbackData;
      foGainers = fallbackData; // Fallback provides same list for both
    }

    // Attach related news from Supabase
    await attachRelatedNews(allGainers);
    await attachRelatedNews(foGainers);

    return Response.json({
      ok: true,
      date: new Date().toISOString().slice(0, 10),
      data_source: dataSource,
      nse_timestamp: nseTimestamp || null,
      all_gainers: allGainers,
      fo_gainers: foGainers,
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
