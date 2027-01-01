import { supabaseAdmin } from "@/lib/supabase";

export async function GET() {
  if (process.env.NODE_ENV !== "development") return new Response(null, { status: 404 });
  const now = new Date().toISOString();
  
  const mockEvents = [
    {
      source: "upstox",
      category: "equities_india",
      headline: "📈 Reliance Price Move: +2.40% (₹2950.00)",
      body: "Reliance has moved 2.40% from previous close.",
      external_id: `upstox:price_move:Reliance:mock-${Date.now()}`,
      published_at: now,
      ingested_at: now,
      meta: {
        event_type: "price_move",
        symbol: "Reliance",
        last_price: 2950.00,
        prev_close: 2880.85,
        change_pct: 2.40,
        volume: 4500000,
        ohlc: { high: 2965, low: 2890, open: 2895 }
      }
    },
    {
      source: "upstox",
      category: "equities_india",
      headline: "🔥 ICICI Bank Big Move: +4.15% (₹1250.00)",
      body: "ICICI Bank has moved 4.15% from previous close.",
      external_id: `upstox:big_mover:ICICI Bank:mock-${Date.now()}`,
      published_at: now,
      ingested_at: now,
      meta: {
        event_type: "big_mover",
        symbol: "ICICI Bank",
        last_price: 1250.00,
        prev_close: 1200.19,
        change_pct: 4.15,
        volume: 12500000,
        ohlc: { high: 1260, low: 1210, open: 1215 }
      }
    },
    {
      source: "upstox",
      category: "equities_india",
      headline: "📈 TCS Price Move: +1.85% (₹3850.00)",
      body: "TCS has moved 1.85% from previous close.",
      external_id: `upstox:price_move:TCS:mock-${Date.now()}`,
      published_at: now,
      ingested_at: now,
      meta: {
        event_type: "price_move",
        symbol: "TCS",
        last_price: 3850.00,
        prev_close: 3780.00,
        change_pct: 1.85,
        volume: 2500000,
        ohlc: { high: 3870, low: 3790, open: 3800 }
      }
    }
  ];

  const { data, error } = await supabaseAdmin.from('raw_events').upsert(mockEvents);
  
  if (error) {
    return Response.json({ ok: false, error: error.message });
  }
  
  return Response.json({ ok: true, message: "Mock gainers injected successfully" });
}
