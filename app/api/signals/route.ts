import { allowOwner, unauthorized } from "@/lib/access";
import { NextRequest } from "next/server";
import { supabaseAdmin } from "@/lib/supabase";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

export async function GET(request: NextRequest) {
  if (!allowOwner(request)) return unauthorized();
  try {
    const { searchParams } = new URL(request.url);
    const minConfidence = parseInt(searchParams.get("min_confidence") || "0", 10);
    const limit = parseInt(searchParams.get("limit") || "50", 10);

    const { data: connections, error } = await supabaseAdmin
      .from("connections")
      .select(`
        id,
        event_a_id,
        event_b_id,
        similarity_score,
        confidence,
        mechanism,
        instruments_affected,
        deep_writeup,
        created_at,
        event_a:event_a_id (
          id,
          source,
          category,
          headline,
          published_at,
          enriched_events (
            summary,
            sentiment_score,
            tickers
          )
        ),
        event_b:event_b_id (
          id,
          source,
          category,
          headline,
          published_at,
          enriched_events (
            summary,
            sentiment_score,
            tickers
          )
        ),
        outcomes (
          id,
          acted_on,
          outcome,
          notes,
          pnl_percent,
          updated_at
        )
      `)
      .gte("confidence", minConfidence)
      .order("created_at", { ascending: false })
      .limit(limit);

    if (error) {
      console.error("[signals] Supabase query error:", error.message);
      return Response.json({ error: error.message }, { status: 500 });
    }

    return Response.json({ signals: connections || [] });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("[signals] Unhandled error:", message);
    return Response.json({ error: message }, { status: 500 });
  }
}
