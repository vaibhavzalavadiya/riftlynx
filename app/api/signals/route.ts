import { allowOwner, unauthorized } from "@/lib/access";
import { NextRequest } from "next/server";
import { supabaseAdmin } from "@/lib/supabase";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

export async function GET(request: NextRequest) {
  const owner = allowOwner(request);
  try {
    const { searchParams } = new URL(request.url);
    if (searchParams.get("journal") === "1" && !owner) return unauthorized();
    const minimum = owner ? 0 : 70;
    const minConfidence = Math.max(minimum, Number.parseInt(searchParams.get("min_confidence") ?? "", 10) || minimum);
    const limit = Math.max(1, Math.min(50, Number.parseInt(searchParams.get("limit") ?? "", 10) || 50));

    const { data: connections, error } = await supabaseAdmin
      .from("connections")
      .select(owner ? `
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
      ` : `
        id, confidence, mechanism, instruments_affected, created_at, deep_writeup,
        event_a:event_a_id(source,headline,published_at),
        event_b:event_b_id(source,headline,published_at)
      `)
      .gte("confidence", minConfidence)
      .order("created_at", { ascending: false })
      .limit(limit);

    if (error) {
      console.error("[signals] Supabase query error:", error.message);
      return Response.json({ error: "Signals unavailable" }, { status: 500 });
    }

    return Response.json({ signals: connections || [], canEdit: owner }, {
      headers: { "Cache-Control": "private, no-store", Vary: "Cookie" },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("[signals] Unhandled error:", message);
    return Response.json({ error: "Signals unavailable" }, { status: 500 });
  }
}
