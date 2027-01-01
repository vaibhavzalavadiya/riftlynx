import { allowOwner, unauthorized } from "@/lib/access";
import { NextRequest } from "next/server";
import { supabaseAdmin } from "@/lib/supabase";
import { callLLM } from "@/lib/openrouter";
import { generateEmbedding } from "@/lib/embeddings";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// ---------------------------------------------------------------------------
// System prompt for the AI Brain
// ---------------------------------------------------------------------------

const CHAT_SYSTEM_PROMPT = `You are Riftlynx AI — a finance intelligence assistant embedded inside a personal market research platform.

The user's platform ingests real-time news, prices, and macro data across: Crypto, Commodities (crude oil, natural gas), Precious Metals (gold, silver), Indian Equities (NSE), Global Macro (FRED rates, forex, VIX, global indices), and India Economy.

You will be given CONTEXT — a set of recent enriched events retrieved from the user's knowledge base via vector similarity search. Use this context to answer the user's question with specific, data-driven insight.

Rules:
- Be concise and actionable. No filler.
- ALWAYS cite which events from the context you're referencing. Use the format [Event #N] to cite.
- If the context doesn't contain relevant information, say so honestly and provide your best general analysis.
- For price-related questions, reference specific values and changes from the context.
- For "why" questions, trace causal chains through the events.
- You are NOT giving trading advice. You are surfacing research intelligence.
- Format your response in clean markdown with bullet points for key takeaways.
- End with a "🔍 Key Takeaways" section summarizing 2-3 actionable insights.`;

// ---------------------------------------------------------------------------
// POST Handler
// ---------------------------------------------------------------------------

export async function POST(request: NextRequest) {
  if (!allowOwner(request)) return unauthorized();
  try {
    const body = await request.json();
    const { question, history } = body as {
      question: string;
      history?: { role: string; content: string }[];
    };

    if (!question || question.trim().length === 0) {
      return Response.json({ error: "Question is required" }, { status: 400 });
    }

    const startTime = Date.now();

    // ── 1. Generate embedding for the question ──────────────────────────
    let queryEmbedding: number[] | null = null;
    try {
      queryEmbedding = await generateEmbedding(question);
    } catch (embErr) {
      console.warn("[chat] Embedding generation failed:", embErr);
    }

    // ── 2. Vector similarity search for relevant events ─────────────────
    interface SimilarEvent {
      id: string;
      event_id: string;
      headline: string;
      summary: string;
      tickers: string[];
      sector: string;
      category: string;
      sentiment_score: number;
      published_at: string;
      similarity: number;
    }

    let relevantEvents: SimilarEvent[] = [];

    if (queryEmbedding) {
      const { data: matches, error: matchErr } = await supabaseAdmin.rpc(
        "match_enriched_events",
        {
          query_embedding: queryEmbedding,
          match_threshold: 0.60, // Lower threshold for broader context
          match_count: 12,
          filter_days: 30,
        }
      );

      if (!matchErr && matches) {
        relevantEvents = matches;
      }
    }

    // ── 3. Also fetch recent high-confidence signals ────────────────────
    const { data: recentSignals } = await supabaseAdmin
      .from("connections")
      .select("mechanism, confidence, instruments_affected, deep_writeup, created_at")
      .gte("confidence", 70)
      .order("created_at", { ascending: false })
      .limit(5);

    // ── 4. Fetch latest macro snapshots for context ─────────────────────
    const { data: macroSnaps } = await supabaseAdmin
      .from("macro_snapshots")
      .select("indicator, name, value, change_pct, unit, updated_at")
      .order("updated_at", { ascending: false })
      .limit(20);

    // De-duplicate macro snapshots by indicator
    const macroMap = new Map<string, (typeof macroSnaps extends (infer U)[] | null ? U : never)>();
    if (macroSnaps) {
      for (const snap of macroSnaps) {
        if (!macroMap.has(snap.indicator)) {
          macroMap.set(snap.indicator, snap);
        }
      }
    }
    const uniqueMacro = Array.from(macroMap.values());

    // ── 5. Build context prompt ─────────────────────────────────────────
    const contextParts: string[] = [];

    if (relevantEvents.length > 0) {
      contextParts.push("## Relevant Events from Knowledge Base\n");
      relevantEvents.forEach((evt, idx) => {
        const sentimentLabel =
          evt.sentiment_score > 0.2 ? "Bullish" : evt.sentiment_score < -0.2 ? "Bearish" : "Neutral";
        contextParts.push(
          `[Event #${idx + 1}] (Similarity: ${(evt.similarity * 100).toFixed(0)}%, ${sentimentLabel}, ${evt.sector})\n` +
          `  Headline: ${evt.headline}\n` +
          `  AI Summary: ${evt.summary}\n` +
          `  Tickers: ${evt.tickers?.join(", ") || "N/A"}\n` +
          `  Published: ${evt.published_at}\n`
        );
      });
    }

    if (recentSignals && recentSignals.length > 0) {
      contextParts.push("\n## Recent High-Confidence Signals\n");
      recentSignals.forEach((sig, idx) => {
        contextParts.push(
          `[Signal #${idx + 1}] (${sig.confidence}% confidence)\n` +
          `  Mechanism: ${sig.mechanism}\n` +
          `  Instruments: ${sig.instruments_affected?.join(", ") || "N/A"}\n` +
          (sig.deep_writeup ? `  Deep Analysis: ${sig.deep_writeup}\n` : "")
        );
      });
    }

    if (uniqueMacro.length > 0) {
      contextParts.push("\n## Current Market Snapshot\n");
      uniqueMacro.forEach((snap) => {
        const changeStr = snap.change_pct
          ? ` (${snap.change_pct >= 0 ? "+" : ""}${snap.change_pct.toFixed(2)}%)`
          : "";
        const valStr = snap.unit === "%" ? `${snap.value.toFixed(2)}%` : snap.value.toLocaleString("en-US", { maximumFractionDigits: 2 });
        contextParts.push(`  ${snap.indicator}: ${valStr}${changeStr}`);
      });
    }

    const contextBlock = contextParts.length > 0
      ? `\n---\nCONTEXT (from the user's finance intelligence database):\n${contextParts.join("\n")}\n---\n`
      : "\n---\n(No directly relevant events found in the knowledge base for this query)\n---\n";

    // ── 6. Build conversation messages ──────────────────────────────────
    const userPrompt = `${contextBlock}\n\nUser Question: ${question}`;

    // Include recent conversation history for continuity (max last 4 turns)
    const conversationMessages: { role: string; content: string }[] = [];
    if (history && history.length > 0) {
      const recentHistory = history.slice(-8); // Last 4 exchanges (user+assistant pairs)
      conversationMessages.push(...recentHistory);
    }

    // ── 7. Call DeepSeek V4 Flash with high reasoning effort ────────────
    const llmResponse = await callLLM({
      system: CHAT_SYSTEM_PROMPT,
      prompt: userPrompt,
      reasoningEffort: "high",
      temperature: 0.2,
      maxTokens: 4096,
    });

    const answer = llmResponse.content;
    const elapsed = Date.now() - startTime;

    // ── 8. Store in chat history ────────────────────────────────────────
    const contextEventIds = relevantEvents.map((e) => e.event_id);

    await supabaseAdmin.from("chat_history").insert({
      question,
      answer,
      context_event_ids: contextEventIds,
      context_count: relevantEvents.length,
      model: llmResponse.model,
      elapsed_ms: elapsed,
    });

    return Response.json({
      ok: true,
      answer,
      context: {
        events_used: relevantEvents.length,
        signals_used: recentSignals?.length ?? 0,
        macro_indicators: uniqueMacro.length,
      },
      usage: llmResponse.usage,
      elapsed_ms: elapsed,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("[chat] Error:", message);
    return Response.json({ error: message }, { status: 500 });
  }
}

// ── GET: Fetch chat history ──────────────────────────────────────────────────

export async function GET(request: Request) {
  if (!allowOwner(request)) return unauthorized();
  try {
    const { data, error } = await supabaseAdmin
      .from("chat_history")
      .select("id, question, answer, context_count, elapsed_ms, created_at")
      .order("created_at", { ascending: false })
      .limit(30);

    if (error) {
      return Response.json({ error: error.message }, { status: 500 });
    }

    return Response.json({ history: data || [] });
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}
