import { NextRequest } from "next/server";
import { supabaseAdmin } from "@/lib/supabase";
import { callLLMJSON } from "@/lib/openrouter";
import { generateEmbedding } from "@/lib/embeddings";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface RawEvent {
  id: string;
  source: string;
  category: string;
  headline: string;
  body: string | null;
  meta: Record<string, unknown>;
  published_at: string;
}

interface EnrichmentResult {
  tickers: string[];
  sector: string;
  sentiment_score: number;
  impact_score: number;
  category: string;
  summary: string;
}

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

/** Number of un-enriched events to process per invocation */
const BATCH_SIZE = 20;

/** JSON schema for structured LLM output */
const ENRICHMENT_SCHEMA = {
  name: "enrichment",
  strict: true,
  schema: {
    type: "object",
    properties: {
      tickers: {
        type: "array",
        items: { type: "string" },
        description:
          "Ticker symbols or instrument codes mentioned or implied (e.g. WTI, BRENT, CL, NG, NIFTY, BTC). Use standard market abbreviations.",
      },
      sector: {
        type: "string",
        enum: [
          "energy",
          "commodities",
          "equities",
          "crypto",
          "precious_metals",
          "macro",
          "forex",
          "global_indices",
          "india_macro",
          "geopolitics",
          "other",
        ],
        description: "Primary sector this event belongs to.",
      },
      sentiment_score: {
        type: "number",
        description:
          "Sentiment from -1.0 (strongly bearish / negative for prices) to 1.0 (strongly bullish / positive for prices). Use 0 for neutral or purely informational.",
      },
      impact_score: {
        type: "integer",
        description: "Rate how likely this event is to move prices on a 1-10 scale. 1 = minor/routine, 5 = noteworthy, 8+ = market-moving.",
        minimum: 1,
        maximum: 10,
      },
      category: {
        type: "string",
        enum: [
          "crude_oil",
          "natural_gas",
          "gold",
          "silver",
          "precious_metals",
          "equities_india",
          "crypto",
          "macro",
          "forex",
          "global_indices",
          "india_macro",
          "economic_calendar",
          "geopolitics",
          "supply_demand",
          "inventory",
          "policy",
          "weather",
          "other",
        ],
        description: "Refined category for this event.",
      },
      summary: {
        type: "string",
        description:
          "One concise line summarizing the event's market significance. Focus on what moved or could move and why. No filler words.",
      },
    },
    required: ["tickers", "sector", "sentiment_score", "impact_score", "category", "summary"],
    additionalProperties: false,
  },
};

// ---------------------------------------------------------------------------
// Enrichment prompt
// ---------------------------------------------------------------------------

const SYSTEM_PROMPT = `You are a financial market analyst assistant. Your job is to analyze news events and market data, then extract structured intelligence.

Rules:
- Be precise with ticker symbols. Use standard abbreviations (WTI, BRENT, CL, NG, NIFTY, SENSEX, BTC, ETH, etc.)
- Sentiment score: -1.0 = strongly bearish, 0 = neutral, 1.0 = strongly bullish. Relate sentiment to price impact.
- Impact score: Rate how likely this event is to move prices on a 1-10 scale. 1 = minor/routine, 5 = noteworthy, 8+ = market-moving.
- For price data (not news), base sentiment on whether the price moved significantly from recent levels.
- Category should be the most specific applicable category.
- Summary should be ONE line, max 150 characters, actionable. No generic filler.`;

function buildUserPrompt(event: RawEvent): string {
  const parts = [
    `Source: ${event.source}`,
    `Category: ${event.category}`,
    `Headline: ${event.headline}`,
  ];

  if (event.body) {
    parts.push(`Body: ${event.body}`);
  }

  if (event.meta && Object.keys(event.meta).length > 0) {
    parts.push(`Metadata: ${JSON.stringify(event.meta)}`);
  }

  parts.push(`Published: ${event.published_at}`);

  return parts.join("\n");
}

// ---------------------------------------------------------------------------
// Route handler
// ---------------------------------------------------------------------------

export const dynamic = "force-dynamic";
export const maxDuration = 60; // Allow up to 60s for batch LLM calls

export async function GET(request: NextRequest) {
  // ── Auth check (same as ingestion) ──────────────────────────────────
  const cronSecret = process.env.CRON_SECRET;
  const isDev = process.env.NODE_ENV === "development";
  if (cronSecret && !isDev) {
    const authHeader = request.headers.get("authorization");
    if (authHeader !== `Bearer ${cronSecret}`) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }
  }

  const startTime = Date.now();

  // ── Fetch un-enriched raw events ────────────────────────────────────
  const { data: rawEvents, error: fetchError } = await supabaseAdmin
    .from("raw_events")
    .select("id, source, category, headline, body, meta, published_at")
    .not(
      "id",
      "in",
      // Subquery: get event_ids that already have enrichments
      `(SELECT event_id FROM enriched_events)`
    )
    .order("published_at", { ascending: false })
    .limit(BATCH_SIZE);

  // If the NOT IN subquery doesn't work with Supabase's PostgREST,
  // fall back to a left join approach
  let eventsToEnrich: RawEvent[] = rawEvents ?? [];

  if (fetchError) {
    // Fallback: fetch raw events and filter out already-enriched ones
    const { data: allRaw, error: rawErr } = await supabaseAdmin
      .from("raw_events")
      .select("id, source, category, headline, body, meta, published_at")
      .order("published_at", { ascending: false })
      .limit(BATCH_SIZE * 2);

    if (rawErr) {
      return Response.json(
        { error: `Failed to fetch raw events: ${rawErr.message}` },
        { status: 500 }
      );
    }

    if (allRaw && allRaw.length > 0) {
      const ids = allRaw.map((e) => e.id);
      const { data: existingEnrichments } = await supabaseAdmin
        .from("enriched_events")
        .select("event_id")
        .in("event_id", ids);

      const enrichedIds = new Set(
        (existingEnrichments ?? []).map((e) => e.event_id)
      );
      eventsToEnrich = allRaw
        .filter((e) => !enrichedIds.has(e.id))
        .slice(0, BATCH_SIZE);
    }
  }

  if (eventsToEnrich.length === 0) {
    return Response.json({
      ok: true,
      message: "No un-enriched events found.",
      enriched: 0,
      elapsed_ms: Date.now() - startTime,
    });
  }

  // ── Enrich each event via LLM ───────────────────────────────────────
  const results: {
    event_id: string;
    headline: string;
    status: "success" | "error";
    error?: string;
    enrichment?: EnrichmentResult;
  }[] = [];

  let successCount = 0;
  let errorCount = 0;

  for (const event of eventsToEnrich) {
    try {
      const { parsed } = await callLLMJSON<EnrichmentResult>({
        system: SYSTEM_PROMPT,
        prompt: buildUserPrompt(event),
        reasoningEffort: "medium", // "default" effort for standard enrichment
        temperature: 0.1,
        maxTokens: 2048,
        jsonSchema: ENRICHMENT_SCHEMA,
      });

      // Clamp sentiment to [-1, 1]
      const sentiment = Math.max(-1, Math.min(1, parsed.sentiment_score));

      // Generate vector embedding for summary (pgvector)
      let embedding: number[] | null = null;
      try {
        embedding = await generateEmbedding(parsed.summary);
      } catch (embErr) {
        console.warn("Embedding generation warning:", embErr);
      }

      // Insert into enriched_events
      const { error: insertError } = await supabaseAdmin
        .from("enriched_events")
        .upsert(
          {
            event_id: event.id,
            tickers: parsed.tickers,
            sector: parsed.sector,
            sentiment_score: sentiment,
            impact_score: parsed.impact_score || 1, // Store impact score
            category: parsed.category,
            summary: parsed.summary,
            embedding,
          },
          { onConflict: "event_id", ignoreDuplicates: true }
        );

      if (insertError) {
        throw new Error(`Supabase insert error: ${insertError.message}`);
      }

      results.push({
        event_id: event.id,
        headline: event.headline,
        status: "success",
        enrichment: { ...parsed, sentiment_score: sentiment },
      });
      successCount++;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      results.push({
        event_id: event.id,
        headline: event.headline,
        status: "error",
        error: message,
      });
      errorCount++;
    }
  }

  const elapsed = Date.now() - startTime;

  return Response.json({
    ok: errorCount === 0,
    timestamp: new Date().toISOString(),
    elapsed_ms: elapsed,
    total_candidates: eventsToEnrich.length,
    enriched: successCount,
    errors: errorCount,
    results,
  });
}
