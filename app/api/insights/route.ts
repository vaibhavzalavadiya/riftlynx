import { NextRequest } from "next/server";
import { supabaseAdmin } from "@/lib/supabase";
import { callLLM } from "@/lib/openrouter";

export const dynamic = "force-dynamic";
export const maxDuration = 120; // 2 minutes

// 1. GET: Fetch active insights
export async function GET(request: NextRequest) {
  try {
    const { data: insights, error } = await supabaseAdmin
      .from("ai_insights")
      .select("*")
      .eq("is_active", true)
      .gt("expires_at", new Date().toISOString())
      .order("created_at", { ascending: false })
      .limit(3);

    if (error && error.code !== "PGRST116") {
      throw error;
    }

    return Response.json({ insights: insights || [] });
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}

// 2. POST: Generate new insights based on recent events/connections
export async function POST(request: NextRequest) {
  try {
    // Basic auth check
    const cronSecret = process.env.CRON_SECRET;
    const isDev = process.env.NODE_ENV === "development";
    if (cronSecret && !isDev) {
      const authHeader = request.headers.get("authorization") || request.headers.get("Authorization");
      if (authHeader !== `Bearer ${cronSecret}`) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }
    }

    // Deactivate expired insights
    await supabaseAdmin
      .from("ai_insights")
      .update({ is_active: false })
      .lt("expires_at", new Date().toISOString());

    // Fetch recent high-confidence connections
    const twelveHoursAgo = new Date(Date.now() - 12 * 60 * 60 * 1000).toISOString();
    const { data: recentConnections, error: connError } = await supabaseAdmin
      .from("connections")
      .select("mechanism, reasoning, confidence, instruments")
      .gte("created_at", twelveHoursAgo)
      .gte("confidence", 75)
      .limit(10);

    if (connError) throw connError;

    // Fetch recent high-impact events
    const { data: highImpactEvents, error: eventsError } = await supabaseAdmin
      .from("enriched_events")
      .select("summary, impact_score, sector")
      .gte("enriched_at", twelveHoursAgo)
      .gte("impact_score", 8)
      .limit(10);

    if (eventsError) throw eventsError;

    if ((!recentConnections || recentConnections.length === 0) && (!highImpactEvents || highImpactEvents.length === 0)) {
       return Response.json({ message: "No significant recent activity to generate insights for." });
    }

    // Build context
    let contextStr = "Here is the recent high-signal market activity:\n\n";
    if (recentConnections && recentConnections.length > 0) {
      contextStr += "### Cross-Asset Signals (AI Detected):\n";
      recentConnections.forEach(c => {
        contextStr += `- [Confidence: ${c.confidence}%] ${c.mechanism} affecting ${c.instruments?.join(", ")}. Reasoning: ${c.reasoning}\n`;
      });
    }

    if (highImpactEvents && highImpactEvents.length > 0) {
      contextStr += "\n### High-Impact Events:\n";
      highImpactEvents.forEach(e => {
        contextStr += `- [${e.sector}] [Impact: ${e.impact_score}/10] ${e.summary}\n`;
      });
    }

    const SYSTEM_PROMPT = `You are Riftowl AI, a proactive elite market intelligence system. 
Review the recent high-signal activity (connections and events). 
Identify ONE major non-obvious pattern, brewing risk, or under-the-radar opportunity. 

Output your insight in plain text, strictly following this format:
TYPE: [pattern|warning|opportunity]
CONTENT: [Your 2-3 sentence punchy, highly actionable insight. Start with "Riftowl Thinks: " or "Pattern Detected: " or "Risk Warning: "]

If you don't see any compelling non-obvious insight, reply with "NONE".`;

    const llmResponse = await callLLM({
      system: SYSTEM_PROMPT,
      prompt: contextStr,
      maxTokens: 500,
    });

    const output = llmResponse.content.trim();
    if (output === "NONE" || !output.includes("TYPE:") || !output.includes("CONTENT:")) {
      return Response.json({ message: "No compelling insight generated." });
    }

    const typeMatch = output.match(/TYPE:\s*(.*)/i);
    const contentMatch = output.match(/CONTENT:\s*([\s\S]*)/i);

    if (typeMatch && contentMatch) {
      const type = typeMatch[1].trim().toLowerCase();
      const content = contentMatch[1].trim();

      const { error: insertError } = await supabaseAdmin
        .from("ai_insights")
        .insert({
          type: type,
          content: content,
          is_active: true
        });

      if (insertError) throw insertError;

      return Response.json({ message: "Insight generated successfully.", insight: content });
    } else {
       return Response.json({ message: "Failed to parse insight format." });
    }

  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}
