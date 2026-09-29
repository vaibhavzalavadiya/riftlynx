import { NextRequest } from "next/server";
import { supabaseAdmin } from "@/lib/supabase";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const category = searchParams.get("category");
    const categories = searchParams.get("categories"); // comma-separated
    const limit = parseInt(searchParams.get("limit") || "50", 10);

    let query = supabaseAdmin
      .from("raw_events")
      .select(`
        id,
        source,
        category,
        headline,
        body,
        url,
        meta,
        published_at,
        ingested_at,
        enriched_events (
          id,
          tickers,
          sector,
          sentiment_score,
          category,
          summary,
          enriched_at
        )
      `)
      .order("published_at", { ascending: false })
      .limit(limit);

    if (categories) {
      // Multi-category filter: ?categories=gold,silver,precious_metals
      const cats = categories.split(",").map((c) => c.trim()).filter(Boolean);
      if (cats.length > 0) {
        query = query.in("category", cats);
      }
    } else if (category && category !== "all") {
      query = query.eq("category", category);
    }

    const { data, error } = await query;

    if (error) {
      console.error("[events] Supabase query error:", error.message);
      return Response.json({ error: error.message }, { status: 500 });
    }

    return Response.json({ events: data || [] });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("[events] Unhandled error:", message);
    return Response.json({ error: message }, { status: 500 });
  }
}
