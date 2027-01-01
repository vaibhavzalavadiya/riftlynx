import { allowOwner, unauthorized } from "@/lib/access";
import { NextRequest } from "next/server";
import { supabaseAdmin } from "@/lib/supabase";
import { callLLM } from "@/lib/openrouter";
import { generateEmbedding } from "@/lib/embeddings";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

// ---------------------------------------------------------------------------
// POST: Explain why a specific event matters / why this asset is moving
// ---------------------------------------------------------------------------

export async function POST(request: NextRequest) {
  if (!allowOwner(request)) return unauthorized();
  try {
    const body = await request.json();
    const { event_id, headline, summary, tickers, sector } = body as {
      event_id: string;
      headline: string;
      summary?: string;
      tickers?: string[];
      sector?: string;
    };

    if (!event_id || !headline) {
      return Response.json({ error: "event_id and headline are required" }, { status: 400 });
    }

    const startTime = Date.now();

    // ── 1. Check cache first ──
    const { data: cached } = await supabaseAdmin
      .from("event_explanations")
      .select("explanation")
      .eq("event_id", event_id)
      .single();

    if (cached?.explanation) {
      return Response.json({
        ok: true,
        explanation: cached.explanation,
        cached: true,
        elapsed_ms: Date.now() - startTime,
      });
    }

    // ── 2. Vector search for related events ──
    const searchText = `${headline} ${summary || ""}`;
    let relatedEvents: { headline: string; summary: string; sector: string; sentiment_score: number; published_at: string; similarity: number }[] = [];

    try {
      const embedding = await generateEmbedding(searchText);
      if (embedding) {
        const { data: matches } = await supabaseAdmin.rpc(
          "match_enriched_events",
          {
            query_embedding: embedding,
            match_threshold: 0.65,
            match_count: 8,
            filter_days: 14,
          }
        );

        if (matches) {
          relatedEvents = matches.filter(
            (m: { event_id: string }) => m.event_id !== event_id
          );
        }
      }
    } catch (embErr) {
      console.warn("[explain] Embedding search failed:", embErr);
    }

    // ── 3. Fetch recent signals involving the same tickers ──
    let relatedSignals: { mechanism: string; confidence: number; instruments_affected: string[] }[] = [];
    if (tickers && tickers.length > 0) {
      const { data: signals } = await supabaseAdmin
        .from("connections")
        .select("mechanism, confidence, instruments_affected")
        .gte("confidence", 60)
        .order("created_at", { ascending: false })
        .limit(20);

      if (signals) {
        const tickerSet = new Set(tickers.map(t => t.toUpperCase()));
        relatedSignals = signals.filter((s: { instruments_affected: string[] }) =>
          s.instruments_affected?.some((i: string) => tickerSet.has(i.toUpperCase()))
        ).slice(0, 4);
      }
    }

    // ── 4. Fetch macro context ──
    const { data: macroSnaps } = await supabaseAdmin
      .from("macro_snapshots")
      .select("indicator, name, value, change_pct, unit")
      .order("updated_at", { ascending: false })
      .limit(15);

    const macroMap = new Map<string, typeof macroSnaps extends (infer U)[] | null ? U : never>();
    if (macroSnaps) {
      for (const snap of macroSnaps) {
        if (!macroMap.has(snap.indicator)) macroMap.set(snap.indicator, snap);
      }
    }

    // ── 5. Build context for LLM ──
    let context = `EVENT TO EXPLAIN:\nHeadline: ${headline}\n`;
    if (summary) context += `AI Summary: ${summary}\n`;
    if (tickers?.length) context += `Tickers: ${tickers.join(", ")}\n`;
    if (sector) context += `Sector: ${sector}\n`;
    context += "\n";

    if (relatedEvents.length > 0) {
      context += "RELATED EVENTS (from vector search):\n";
      relatedEvents.slice(0, 5).forEach((evt, i) => {
        const sentLabel = evt.sentiment_score > 0.2 ? "Bullish" : evt.sentiment_score < -0.2 ? "Bearish" : "Neutral";
        context += `${i + 1}. [${sentLabel}, ${evt.sector}] ${evt.headline} — ${evt.summary} (${evt.published_at?.slice(0, 10)})\n`;
      });
      context += "\n";
    }

    if (relatedSignals.length > 0) {
      context += "ACTIVE AI SIGNALS for these tickers:\n";
      relatedSignals.forEach((sig, i) => {
        context += `${i + 1}. [${sig.confidence}% confidence] ${sig.mechanism} → ${sig.instruments_affected?.join(", ")}\n`;
      });
      context += "\n";
    }

    if (macroMap.size > 0) {
      context += "CURRENT MACRO SNAPSHOT:\n";
      Array.from(macroMap.values()).slice(0, 8).forEach(snap => {
        const changeStr = snap.change_pct ? ` (${snap.change_pct >= 0 ? "+" : ""}${snap.change_pct.toFixed(2)}%)` : "";
        const valStr = snap.unit === "%" ? `${snap.value.toFixed(2)}%` : snap.value.toLocaleString("en-US", { maximumFractionDigits: 2 });
        context += `  ${snap.indicator}: ${valStr}${changeStr}\n`;
      });
    }

    // ── 6. Call LLM ──
    const SYSTEM_PROMPT = `You are Riftlynx AI — a finance intelligence engine. The user clicked "Why?" on a specific market event. Your job is to explain:

1. WHY this event matters for asset prices (the causal chain)
2. HOW it connects to other recent events or patterns
3. WHAT the market implication is (bullish/bearish/neutral for which assets)

Rules:
- Be concise: 3-5 sentences MAX. Think like an elite trading desk analyst.
- If related events form a pattern, HIGHLIGHT IT (e.g., "This is the 3rd supply disruption this week...")
- Reference specific data points from the context (prices, percentages, ratios)
- End with a single bold takeaway sentence starting with "Bottom line:"
- Do NOT use headers, bullet points, or markdown. Write as continuous prose.
- If you truly cannot explain the significance, say "Routine market noise — no significant price catalyst detected."`;

    const llmResponse = await callLLM({
      system: SYSTEM_PROMPT,
      prompt: context,
      temperature: 0.15,
      maxTokens: 500,
    });

    const explanation = llmResponse.content.trim();

    // ── 7. Cache the result ──
    await supabaseAdmin
      .from("event_explanations")
      .upsert(
        { event_id, explanation, created_at: new Date().toISOString() },
        { onConflict: "event_id" }
      );

    return Response.json({
      ok: true,
      explanation,
      related_events: relatedEvents.length,
      related_signals: relatedSignals.length,
      cached: false,
      elapsed_ms: Date.now() - startTime,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("[explain] Error:", message);
    return Response.json({ error: message }, { status: 500 });
  }
}
