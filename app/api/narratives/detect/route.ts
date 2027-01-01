import { allowJob, unauthorized } from "@/lib/access";
import { NextRequest } from "next/server";
import { supabaseAdmin } from "@/lib/supabase";
import { callLLMJSON } from "@/lib/openrouter";

export const dynamic = "force-dynamic";
export const maxDuration = 60; // Allow 60s for analysis

const NARRATIVE_SCHEMA = {
  name: "market_narratives",
  strict: true,
  schema: {
    type: "object",
    properties: {
      narratives: {
        type: "array",
        items: {
          type: "object",
          properties: {
            title: {
              type: "string",
              description: "A short, punchy title for this narrative (e.g., 'US-Iran Oil Supply Tensions' or 'AI Data Center Power Demand')",
            },
            summary: {
              type: "string",
              description: "A 2-3 sentence summary explaining the evolving situation and its market implications.",
            },
            sector: {
              type: "string",
              description: "The primary sector (e.g., energy, crypto, macro, precious_metals)",
            },
            tickers: {
              type: "array",
              items: { type: "string" },
              description: "List of relevant tickers (e.g., WTI, BRENT, BTC, NVDA)",
            },
            event_ids: {
              type: "array",
              items: { type: "string" },
              description: "List of exactly matched event IDs from the provided context that belong to this narrative.",
            },
          },
          required: ["title", "summary", "sector", "tickers", "event_ids"],
          additionalProperties: false,
        },
      },
    },
    required: ["narratives"],
    additionalProperties: false,
  },
};

export async function GET(request: NextRequest) {
  if (!allowJob(request)) return unauthorized();
  try {
    const startTime = Date.now();

    // 1. Fetch recent enriched events (last 48 hours)
    const { data: recentEvents, error: fetchErr } = await supabaseAdmin
      .from("raw_events")
      .select(`
        id,
        headline,
        published_at,
        category,
        enriched_events ( summary, tickers, sector, sentiment_score, impact_score )
      `)
      .gte("published_at", new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString())
      .order("published_at", { ascending: false })
      .limit(100);

    if (fetchErr) throw fetchErr;

    // Filter only events that have been enriched and are somewhat impactful (e.g., impact_score >= 4)
    const significantEvents = (recentEvents || []).filter((e: any) => {
      const enrichment = e.enriched_events?.[0];
      return enrichment && enrichment.impact_score >= 4;
    });

    if (significantEvents.length < 5) {
      return Response.json({ ok: true, message: "Not enough significant events to detect narratives." });
    }

    // 2. Prepare context for the LLM
    let context = "RECENT MARKET EVENTS:\n\n";
    significantEvents.forEach((evt: any, i) => {
      const en = evt.enriched_events[0];
      context += `ID: ${evt.id}\n`;
      context += `Headline: ${evt.headline}\n`;
      context += `Summary: ${en.summary}\n`;
      context += `Sector: ${en.sector} | Tickers: ${en.tickers?.join(", ")}\n`;
      context += `Impact: ${en.impact_score}/10 | Sentiment: ${en.sentiment_score}\n\n`;
    });

    const SYSTEM_PROMPT = `You are a Chief Market Strategist. Your job is to identify evolving narratives (themes/stories) by clustering the provided market events.

Look for connected events that tell a broader story (e.g., multiple news pieces about a supply chain disruption, shifting Fed policy, or a sustained rally in a specific crypto sector).
Only create a narrative if there are AT LEAST 2 events that clearly relate to it.
An event can belong to multiple narratives if appropriate.
Return a structured JSON list of these narratives.`;

    // 3. Call LLM to extract narratives
    const llmResponse = await callLLMJSON<{ narratives: any[] }>({
      system: SYSTEM_PROMPT,
      prompt: context,
      jsonSchema: NARRATIVE_SCHEMA,
      temperature: 0.1,
    });

    const narratives = llmResponse.parsed.narratives;

    // 4. Update the DB (upsert based on title, to keep track of evolving stories)
    let upsertedCount = 0;
    for (const narrative of narratives) {
      if (narrative.event_ids.length < 2) continue; // Safety check

      const { error: upsertErr } = await supabaseAdmin
        .from("narratives")
        .upsert({
          title: narrative.title,
          summary: narrative.summary,
          sector: narrative.sector,
          tickers: narrative.tickers,
          event_ids: narrative.event_ids,
          status: "active",
          updated_at: new Date().toISOString()
        }, { onConflict: "title" });

      if (upsertErr) {
        console.error("[narratives] Error upserting narrative:", upsertErr);
      } else {
        upsertedCount++;
      }
    }

    // 5. Mark older narratives as dormant if they haven't been updated in 3 days
    await supabaseAdmin
      .from("narratives")
      .update({ status: "dormant" })
      .eq("status", "active")
      .lt("updated_at", new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString());

    return Response.json({
      ok: true,
      narratives_detected: narratives.length,
      narratives_saved: upsertedCount,
      elapsed_ms: Date.now() - startTime
    });

  } catch (err) {
    console.error("[narratives] Error:", err);
    return Response.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}
