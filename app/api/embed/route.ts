import { NextRequest } from "next/server";
import { supabaseAdmin } from "@/lib/supabase";
import { generateEmbedding } from "@/lib/embeddings";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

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

  // Find enriched events missing embeddings
  const { data: missingEvents, error: fetchErr } = await supabaseAdmin
    .from("enriched_events")
    .select("id, summary")
    .is("embedding", null)
    .limit(30);

  if (fetchErr) {
    return Response.json(
      { error: `Failed to fetch enriched events: ${fetchErr.message}` },
      { status: 500 }
    );
  }

  if (!missingEvents || missingEvents.length === 0) {
    return Response.json({
      ok: true,
      message: "All enriched events have vector embeddings!",
      embedded: 0,
      elapsed_ms: Date.now() - startTime,
    });
  }

  let successCount = 0;
  const errors: string[] = [];

  for (const item of missingEvents) {
    try {
      const vector = await generateEmbedding(item.summary);
      const { error: updateErr } = await supabaseAdmin
        .from("enriched_events")
        .update({ embedding: vector })
        .eq("id", item.id);

      if (updateErr) {
        errors.push(`ID ${item.id}: ${updateErr.message}`);
      } else {
        successCount++;
      }
    } catch (err) {
      errors.push(`ID ${item.id}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  return Response.json({
    ok: errors.length === 0,
    total_candidates: missingEvents.length,
    embedded: successCount,
    errors: errors.length > 0 ? errors : undefined,
    elapsed_ms: Date.now() - startTime,
  });
}
