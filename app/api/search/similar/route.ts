import { allowOwner, unauthorized } from "@/lib/access";
import { NextRequest } from "next/server";
import { supabaseAdmin } from "@/lib/supabase";
import { generateEmbedding } from "@/lib/embeddings";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  if (!allowOwner(request)) return unauthorized();
  const { searchParams } = new URL(request.url);
  const query = searchParams.get("q") || searchParams.get("query");
  const threshold = parseFloat(searchParams.get("threshold") || "0.70");
  const limit = parseInt(searchParams.get("limit") || "5", 10);
  const days = parseInt(searchParams.get("days") || "90", 10);

  if (!query) {
    return Response.json(
      {
        error: "Missing search query parameter 'q'. Example: /api/search/similar?q=crude+oil+price+spike",
      },
      { status: 400 }
    );
  }

  const startTime = Date.now();

  try {
    const queryEmbedding = await generateEmbedding(query);

    const { data: matches, error } = await supabaseAdmin.rpc(
      "match_enriched_events",
      {
        query_embedding: queryEmbedding,
        match_threshold: threshold,
        match_count: limit,
        filter_days: days,
      }
    );

    if (error) {
      return Response.json(
        { error: `Similarity search error: ${error.message}` },
        { status: 500 }
      );
    }

    return Response.json({
      ok: true,
      query,
      threshold,
      count: matches?.length ?? 0,
      elapsed_ms: Date.now() - startTime,
      matches: matches || [],
    });
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}
