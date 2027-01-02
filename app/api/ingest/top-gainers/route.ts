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

interface NSEGainerItem {
  symbol: string;
  series: string;
  open_price: number;
  high_price: number;
  low_price: number;
  ltp: number;
  prev_price: number;
  netPrice: number;
  trade_quantity: number;
  turnover: number;
  perChange: number;
}

interface NSEResponse {
  NIFTY?: { data: NSEGainerItem[]; timestamp: string };
  allSec?: { data: NSEGainerItem[]; timestamp: string };
  FOSec?: { data: NSEGainerItem[]; timestamp: string };
  timestamp?: string;
}

// ---------------------------------------------------------------------------
// NSE Fetch Logic
// ---------------------------------------------------------------------------

const NSE_BASE = "https://www.nseindia.com/";
const NSE_GAINERS_URL = "https://www.nseindia.com/api/live-analysis-variations?index=gainers";

const NSE_HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  Accept: "application/json, text/plain, */*",
  "Accept-Language": "en-US,en;q=0.9",
  "Sec-Fetch-Site": "same-origin",
  "Sec-Fetch-Mode": "cors",
  "Sec-Fetch-Dest": "empty",
  Referer: "https://www.nseindia.com/market-data/top-gainers-losers",
};

async function fetchNSETopGainers(): Promise<{
  all_gainers: NSEGainerItem[];
  fo_gainers: NSEGainerItem[];
  timestamp: string;
} | null> {
  try {
    const signal = AbortSignal.timeout(10000);
    const homeRes = await fetch(NSE_BASE, { signal, headers: NSE_HEADERS, cache: "no-store", redirect: "follow" });
    if (!homeRes.ok) return null;

    const setCookieHeaders = homeRes.headers.getSetCookie?.() || [];
    const cookies = setCookieHeaders.map((c) => c.split(";")[0]).join("; ");

    const gainersRes = await fetch(NSE_GAINERS_URL, {
      signal,
      headers: { ...NSE_HEADERS, Cookie: cookies },
      cache: "no-store",
    });

    if (!gainersRes.ok) return null;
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
    
    allGainersData.sort((a, b) => b.perChange - a.perChange);
    foGainersData.sort((a, b) => b.perChange - a.perChange);

    return { all_gainers: allGainersData, fo_gainers: foGainersData, timestamp };
  } catch (err) {
    console.error("[ingest-top-gainers] NSE fetch error:", err);
    return null;
  }
}

// ---------------------------------------------------------------------------
// Google News Fetch Logic
// ---------------------------------------------------------------------------

async function fetchGoogleNews(symbol: string, signal: AbortSignal): Promise<RawEvent[]> {
  const newsEvents: RawEvent[] = [];
  try {
    const query = encodeURIComponent(`${symbol} stock news india`);
    const url = `https://news.google.com/rss/search?q=${query}&hl=en-IN&gl=IN&ceid=IN:en`;
    const res = await fetch(url, { cache: "no-store", signal });
    
    if (!res.ok) return newsEvents;
    const xml = await res.text();
    
    const itemRegex = /<item>([\s\S]*?)<\/item>/gi;
    let match;
    
    while ((match = itemRegex.exec(xml)) !== null && newsEvents.length < 2) {
      const itemXml = match[1];
      const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(itemXml);
      const linkMatch = /<link[^>]*>([\s\S]*?)<\/link>/i.exec(itemXml);
      const pubDateMatch = /<pubDate[^>]*>([\s\S]*?)<\/pubDate>/i.exec(itemXml);
      const sourceMatch = /<source[^>]*>([\s\S]*?)<\/source>/i.exec(itemXml);
      
      if (titleMatch && linkMatch) {
        const headline = titleMatch[1]
          .replace(/<!\[CDATA\[(.*?)\]\]>/g, '$1')
          .replace(/&amp;/g, '&')
          .replace(/&quot;/g, '"')
          .replace(/&#39;/g, "'");
        
        const feedName = sourceMatch ? sourceMatch[1].replace(/<!\[CDATA\[(.*?)\]\]>/g, '$1') : "Google News";
        const link = linkMatch[1];
        const publishedAt = pubDateMatch ? new Date(pubDateMatch[1]).toISOString() : new Date().toISOString();
        
        newsEvents.push({
          source: "google_news",
          category: "equities_india",
          headline: headline,
          body: null,
          url: link,
          external_id: `google_news:${link}`,
          meta: {
            event_type: "news",
            symbol: symbol,
            feed_name: feedName,
          },
          published_at: publishedAt,
        });
      }
    }
  } catch (e) {
    console.error(`[ingest-top-gainers] Google News fallback failed for ${symbol}`, e);
  }
  return newsEvents;
}

// ---------------------------------------------------------------------------
// Database Insert
// ---------------------------------------------------------------------------

async function insertEvents(events: RawEvent[]): Promise<{ inserted: number; skipped: number }> {
  // Multiple symbols can share a news URL. Upsert each conflict key once.
  const rows = [...new Map(events.map(e => [JSON.stringify([e.source, e.external_id]), e])).values()];
  if (!rows.length) return { inserted: 0, skipped: 0 };
  const { error } = await supabaseAdmin.from("raw_events")
    .upsert(rows, { onConflict: "source,external_id", ignoreDuplicates: false })
    .abortSignal(AbortSignal.timeout(10000));
  if (error) throw new Error("Top gainers database write failed");
  return { inserted: rows.length, skipped: events.length - rows.length };
}

// ---------------------------------------------------------------------------
// Handler
// ---------------------------------------------------------------------------

export async function GET(req: NextRequest) {
  if (!allowJob(req)) return unauthorized();
  const start = Date.now();

  try {
    const nseData = await fetchNSETopGainers();
    if (!nseData) {
      return Response.json({ ok: false, error: "Failed to fetch NSE data" });
    }

    const topGainersMap = new Map<string, NSEGainerItem>();
    
    nseData.fo_gainers.filter(g => g.perChange > 0).slice(0, 10).forEach(g => topGainersMap.set(g.symbol, g));
    nseData.all_gainers.filter(g => g.perChange > 0).slice(0, 10).forEach(g => topGainersMap.set(g.symbol, g));
    
    const uniqueGainers = Array.from(topGainersMap.values());
    const hourKey = new Date().toISOString().slice(0, 13);
    
    const gainerEvents: RawEvent[] = [];
    const newsEvents: RawEvent[] = [];

    for (const g of uniqueGainers) {
      const eventType = g.perChange >= 3 ? "big_mover" : "price_move";
      
      gainerEvents.push({
        source: "nse_live",
        category: "equities_india",
        headline: `${g.symbol} is up ${g.perChange.toFixed(2)}%`,
        body: `Top gainer moving up. Volume: ${g.trade_quantity}. High: ₹${g.high_price}.`,
        url: null,
        external_id: `nse:top_gainer:${g.symbol}:${hourKey}`,
        meta: {
          event_type: eventType,
          symbol: g.symbol,
          last_price: g.ltp,
          prev_close: g.prev_price,
          change_pct: parseFloat(g.perChange.toFixed(2)),
          volume: g.trade_quantity,
          high: g.high_price,
          low: g.low_price,
          open: g.open_price,
        },
        published_at: new Date().toISOString(),
      });
    }

    // Leave time for persistence even if optional news stalls.
    const deadline = AbortSignal.timeout(12000);
    for (let i = 0; i < uniqueGainers.length && !deadline.aborted; i += 4) {
      const batch = uniqueGainers.slice(i, i + 4);
      const news = await Promise.all(batch.map(g =>
        fetchGoogleNews(g.symbol, AbortSignal.any([deadline, AbortSignal.timeout(4000)]))
      ));
      newsEvents.push(...news.flat());
    }

    const allEvents = [...gainerEvents, ...newsEvents];
    const { inserted, skipped } = await insertEvents(allEvents);

    return Response.json({
      ok: true,
      timestamp: new Date().toISOString(),
      gainers_processed: uniqueGainers.length,
      news_fetched: newsEvents.length,
      inserted,
      skipped,
      elapsed_ms: Date.now() - start,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[ingest-top-gainers] Error:", msg);
    return Response.json(
      { ok: false, error: msg, elapsed_ms: Date.now() - start },
      { status: 500 }
    );
  }
}
