import { NextRequest } from "next/server";
import { supabaseAdmin } from "@/lib/supabase";
import { callLLMJSON } from "@/lib/openrouter";

// ---------------------------------------------------------------------------
// Types & Schemas
// ---------------------------------------------------------------------------

interface ConnectorResult {
  confidence: number;
  mechanism: string;
  instruments_affected: string[];
}

const CONNECTOR_SCHEMA = {
  name: "market_connection",
  strict: true,
  schema: {
    type: "object",
    properties: {
      confidence: {
        type: "integer",
        description:
          "Confidence score from 0 to 100 on whether these two events causally or thematically connect to move market prices.",
      },
      mechanism: {
        type: "string",
        description:
          "One or two concise lines explaining the causal or thematic mechanism linking the two events and how they impact price.",
      },
      instruments_affected: {
        type: "array",
        items: { type: "string" },
        description:
          "List of specific ticker symbols or commodity codes affected (e.g. WTI, BRENT, NG, NIFTY).",
      },
    },
    required: ["confidence", "mechanism", "instruments_affected"],
    additionalProperties: false,
  },
};

const DEEP_ANALYSIS_SCHEMA = {
  name: "deep_signal_analysis",
  strict: true,
  schema: {
    type: "object",
    properties: {
      writeup: {
        type: "string",
        description:
          "A concise 3-4 sentence high-conviction analysis detailing the macro/supply-demand catalyst, price implications, and specific risk factors.",
      },
    },
    required: ["writeup"],
    additionalProperties: false,
  },
};

const PREDICTION_SCHEMA = {
  name: "price_prediction",
  strict: true,
  schema: {
    type: "object",
    properties: {
      predicted_direction: {
        type: "string",
        enum: ["bullish", "bearish", "neutral"],
        description: "The predicted price direction for the affected instruments."
      },
      predicted_timeframe: {
        type: "string",
        description: "The expected timeframe for this move (e.g., '1-3 days', '1 week')."
      }
    },
    required: ["predicted_direction", "predicted_timeframe"],
    additionalProperties: false,
  },
};

export const dynamic = "force-dynamic";
export const maxDuration = 90;

export async function GET(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  const isDev = process.env.NODE_ENV === "development";
  if (cronSecret && !isDev) {
    const authHeader = request.headers.get("authorization");
    if (authHeader !== `Bearer ${cronSecret}`) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }
  }

  const { searchParams } = new URL(request.url);
  const similarityThreshold = parseFloat(searchParams.get("similarity") || "0.70");
  const startTime = Date.now();

  // 1. Fetch recent enriched events with embeddings
  const { data: recentEvents, error: fetchErr } = await supabaseAdmin
    .from("enriched_events")
    .select(`
      id,
      event_id,
      summary,
      tickers,
      sector,
      category,
      embedding,
      raw_events:event_id (
        id,
        headline,
        published_at,
        source
      )
    `)
    .not("embedding", "is", null)
    .order("enriched_at", { ascending: false })
    .limit(20);

  if (fetchErr || !recentEvents) {
    return Response.json(
      { error: `Failed to fetch enriched events: ${fetchErr?.message}` },
      { status: 500 }
    );
  }

  const processedConnections: Record<string, unknown>[] = [];
  const evaluatedPairs = new Set<string>();
  const MAX_PAIRS_PER_RUN = 10;

  for (const current of recentEvents) {
    if (!current.embedding) continue;
    if (processedConnections.length >= MAX_PAIRS_PER_RUN) break;

    // 2. Vector similarity search against past events
    const { data: similarEvents, error: simErr } = await supabaseAdmin.rpc(
      "match_enriched_events",
      {
        query_embedding: current.embedding,
        match_threshold: similarityThreshold,
        match_count: 5,
        filter_days: 7,
        exclude_event_id: current.event_id,
      }
    );

    if (simErr || !similarEvents || similarEvents.length === 0) continue;

    for (const past of similarEvents) {
      const pairKey = [current.event_id, past.event_id].sort().join(":");
      if (evaluatedPairs.has(pairKey)) continue;
      evaluatedPairs.add(pairKey);

      // Check if already evaluated in connections table
      const { data: existing } = await supabaseAdmin
        .from("connections")
        .select("id")
        .or(
          `and(event_a_id.eq.${current.event_id},event_b_id.eq.${past.event_id}),and(event_a_id.eq.${past.event_id},event_b_id.eq.${current.event_id})`
        )
        .limit(1);

      if (existing && existing.length > 0) continue;

      const instrumentsHint = Array.from(
        new Set([...(current.tickers || []), ...(past.tickers || [])])
      ).join(", ") || "energy / commodities";

      const prompt = `Event A: ${current.summary} (Published: ${(current.raw_events as unknown as { published_at?: string })?.published_at || "Recent"})
Event B: ${past.summary} (Published: ${past.published_at})

Do these two events causally or thematically connect in a way that could move the price of ${instrumentsHint}?`;

      try {
        // High reasoning effort for the connector layer
        const { parsed } = await callLLMJSON<ConnectorResult>({
          system:
            "You are a quantitative finance connector intelligence agent. Evaluate whether two distinct market events connect in a causal chain or strong thematic catalyst that moves asset prices. Return a realistic confidence (0-100), concise mechanism (1-2 lines), and affected instruments.",
          prompt,
          reasoningEffort: "high",
          temperature: 0.1,
          maxTokens: 2048,
          jsonSchema: CONNECTOR_SCHEMA,
        });

        parsed.confidence = Math.max(0, Math.min(100, Number(parsed.confidence)));

        // Cross-sector boost: connections spanning different sectors are more valuable
        if (current.sector && past.sector && current.sector !== past.sector) {
          parsed.confidence = Math.min(100, parsed.confidence + 10);
        }

        let deepWriteup: string | null = null;
        let predicted_direction: string | null = null;
        let predicted_timeframe: string | null = null;

        // Step 5: For high-confidence signals (>=85), run deep analysis with xhigh effort
        if (parsed.confidence >= 85) {
          try {
            const deepRes = await callLLMJSON<{ writeup: string }>({
              system:
                "You are a senior hedge fund macro strategist. Write an executive actionable summary of this high-confidence market signal.",
              prompt: `Connection found (${parsed.confidence}% confidence): ${parsed.mechanism}\nAffected instruments: ${parsed.instruments_affected.join(", ")}\n\nEvent A: ${current.summary}\nEvent B: ${past.summary}\n\nProvide the strategic writeup:`,
              reasoningEffort: "max", // xhigh
              temperature: 0.1,
              maxTokens: 2048,
              jsonSchema: DEEP_ANALYSIS_SCHEMA,
            });
            deepWriteup = deepRes.parsed.writeup;

            const predRes = await callLLMJSON<{ predicted_direction: string, predicted_timeframe: string }>({
              system: "You are a quantitative AI predicting short-term price movements based on market signals.",
              prompt: `Analyze this signal and predict the price direction and timeframe.\n\nSignal: ${parsed.mechanism}\nAffected: ${parsed.instruments_affected.join(", ")}\nContext: ${deepWriteup}`,
              reasoningEffort: "low",
              temperature: 0.1,
              maxTokens: 500,
              jsonSchema: PREDICTION_SCHEMA
            });
            predicted_direction = predRes.parsed.predicted_direction;
            predicted_timeframe = predRes.parsed.predicted_timeframe;
          } catch (deepErr) {
            console.warn("Deep writeup / prediction generation error:", deepErr);
          }
        }

        // Store into connections table
        const { error: insertErr } = await supabaseAdmin.from("connections").insert({
          event_a_id: current.event_id,
          event_b_id: past.event_id,
          similarity_score: past.similarity,
          confidence: parsed.confidence,
          mechanism: parsed.mechanism,
          instruments_affected: parsed.instruments_affected,
          deep_writeup: deepWriteup,
          predicted_direction: predicted_direction,
          predicted_timeframe: predicted_timeframe,
        });

        if (!insertErr) {
          processedConnections.push({
            event_a: current.summary,
            event_b: past.summary,
            similarity: past.similarity,
            confidence: parsed.confidence,
            mechanism: parsed.mechanism,
            instruments: parsed.instruments_affected,
            deep_writeup: deepWriteup,
          });
        }
      } catch (connErr) {
        console.error("Connection evaluation error:", connErr);
      }
    }
  }

  return Response.json({
    ok: true,
    evaluated_pairs: evaluatedPairs.size,
    new_connections_saved: processedConnections.length,
    connections: processedConnections,
    elapsed_ms: Date.now() - startTime,
  });
}
