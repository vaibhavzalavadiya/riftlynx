import { NextRequest } from "next/server";
import { supabaseAdmin } from "@/lib/supabase";
import { callLLM } from "@/lib/openrouter";

export const dynamic = "force-dynamic";
export const maxDuration = 120; // 2 minutes

// 1. GET: Fetch the latest daily brief
export async function GET(request: NextRequest) {
  try {
    const { data: brief, error } = await supabaseAdmin
      .from("daily_briefs")
      .select("*")
      .order("brief_date", { ascending: false })
      .limit(1)
      .single();

    if (error && error.code !== "PGRST116") {
      throw error;
    }

    return Response.json({ brief: brief || null });
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}

// 2. POST: Generate today's daily brief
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

    const todayDateStr = new Date().toISOString().split("T")[0];

    // Check if brief already exists for today
    const { data: existing } = await supabaseAdmin
      .from("daily_briefs")
      .select("id")
      .eq("brief_date", todayDateStr)
      .single();

    if (existing) {
      return Response.json({ message: "Brief already generated for today." });
    }

    // Fetch last 24h enriched events
    const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const { data: recentEvents, error } = await supabaseAdmin
      .from("enriched_events")
      .select(`
        summary,
        sector,
        impact_score,
        sentiment_score,
        tickers,
        event_id,
        raw_events ( headline )
      `)
      .gte("enriched_at", twentyFourHoursAgo)
      .order("impact_score", { ascending: false });

    if (error) throw error;
    if (!recentEvents || recentEvents.length === 0) {
      return Response.json({ message: "No events in the last 24h to summarize." });
    }

    // Group events by sector for the LLM
    const grouped: Record<string, any[]> = {};
    for (const evt of recentEvents) {
      const s = evt.sector || "other";
      if (!grouped[s]) grouped[s] = [];
      grouped[s].push({
        headline: (evt.raw_events as any)?.headline,
        summary: evt.summary,
        impact: evt.impact_score,
        sentiment: evt.sentiment_score,
        tickers: evt.tickers
      });
    }

    // Convert grouped to a markdown string for context
    let contextStr = "Here are the top events from the last 24h, grouped by sector:\n\n";
    for (const [sector, evts] of Object.entries(grouped)) {
      contextStr += `### Sector: ${sector.toUpperCase()}\n`;
      // Take top 10 most impactful per sector to save tokens
      evts.slice(0, 10).forEach((e) => {
        contextStr += `- [Impact: ${e.impact}/10] ${e.headline} (${e.summary})\n`;
      });
      contextStr += "\n";
    }

    const SYSTEM_PROMPT = `You are a highly intelligent financial AI assistant creating a concise, high-signal Morning Market Briefing for an elite trader.
    
Write a structured briefing based ONLY on the provided recent events. Do not invent news.
Use Markdown. Keep it punchy, professional, and directly actionable.
Format:
## 🌅 Overnight Summary
(2-3 sentences on what drove the markets overall)

## 🎯 Key Sector Moves
(Bullet points highlighting the most impactful sector developments and their associated tickers)

## 🔮 AI Outlook & What to Watch
(Your prediction on how these events correlate and what to watch today. Identify any brewing cross-sector trends)`;

    const llmResponse = await callLLM({
      system: SYSTEM_PROMPT,
      prompt: contextStr,
      reasoningEffort: "max",
      maxTokens: 2000,
    });

    const briefContent = llmResponse.content;

    const { error: insertError } = await supabaseAdmin
      .from("daily_briefs")
      .insert({
        brief_date: todayDateStr,
        content: briefContent
      });

    if (insertError) throw insertError;

    return Response.json({
      message: "Daily brief generated successfully.",
      brief: briefContent
    });

  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}
