import { supabaseAdmin } from "@/lib/supabase";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const startTime = Date.now();

    // ── 1. Sentiment averages by sector (last 30 days) ──────────────────
    const { data: sectorSentiment } = await supabaseAdmin
      .from("enriched_events")
      .select("sector, sentiment_score, enriched_at")
      .gte("enriched_at", new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString())
      .not("sector", "is", null);

    const sectorAgg: Record<string, { total: number; count: number; bullish: number; bearish: number; neutral: number }> = {};
    if (sectorSentiment) {
      for (const row of sectorSentiment) {
        const sector = row.sector || "other";
        if (!sectorAgg[sector]) {
          sectorAgg[sector] = { total: 0, count: 0, bullish: 0, bearish: 0, neutral: 0 };
        }
        sectorAgg[sector].total += row.sentiment_score;
        sectorAgg[sector].count++;
        if (row.sentiment_score > 0.2) sectorAgg[sector].bullish++;
        else if (row.sentiment_score < -0.2) sectorAgg[sector].bearish++;
        else sectorAgg[sector].neutral++;
      }
    }

    const sectorSentimentSummary = Object.entries(sectorAgg).map(([sector, agg]) => ({
      sector,
      avg_sentiment: parseFloat((agg.total / agg.count).toFixed(3)),
      event_count: agg.count,
      bullish: agg.bullish,
      bearish: agg.bearish,
      neutral: agg.neutral,
      bullish_pct: parseFloat(((agg.bullish / agg.count) * 100).toFixed(1)),
    })).sort((a, b) => b.event_count - a.event_count);

    // ── 1b. Fear & Greed Index (composite) ──────────────────────────────
    // Weighted composite: sentiment across sectors → 0-100 scale
    // 0 = Extreme Fear, 50 = Neutral, 100 = Extreme Greed
    let totalWeightedSentiment = 0;
    let totalWeight = 0;
    const sectorWeights: Record<string, number> = {
      crypto: 3, equities: 3, equities_india: 2,
      gold: 1.5, silver: 1, precious_metals: 1,
      macro: 2, forex: 1.5, global_indices: 2,
      crude_oil: 1, natural_gas: 0.5, india_macro: 1.5,
    };
    for (const s of sectorSentimentSummary) {
      const w = sectorWeights[s.sector] ?? 1;
      totalWeightedSentiment += s.avg_sentiment * w;
      totalWeight += w;
    }
    // Raw weighted sentiment is in [-1, 1] → map to [0, 100]
    const rawSentiment = totalWeight > 0 ? totalWeightedSentiment / totalWeight : 0;
    // Clamp to [-1, 1] then scale
    const clampedSentiment = Math.max(-1, Math.min(1, rawSentiment));

    // Factor 2: Bullish ratio across all events
    const totalBullish = sectorSentimentSummary.reduce((a, s) => a + s.bullish, 0);
    const totalBearish = sectorSentimentSummary.reduce((a, s) => a + s.bearish, 0);
    const totalSentimentEvents = totalBullish + totalBearish || 1;
    const bullishRatio = totalBullish / totalSentimentEvents; // 0 to 1

    // Composite: 60% weighted sentiment + 40% bullish ratio
    const compositeRaw = 0.6 * ((clampedSentiment + 1) / 2) + 0.4 * bullishRatio;
    const fearGreedScore = Math.round(Math.max(0, Math.min(100, compositeRaw * 100)));

    let fearGreedLabel: string;
    if (fearGreedScore <= 20) fearGreedLabel = "Extreme Fear";
    else if (fearGreedScore <= 40) fearGreedLabel = "Fear";
    else if (fearGreedScore <= 60) fearGreedLabel = "Neutral";
    else if (fearGreedScore <= 80) fearGreedLabel = "Greed";
    else fearGreedLabel = "Extreme Greed";

    // ── 2. Signal win rate by confidence bracket ────────────────────────
    const { data: outcomes } = await supabaseAdmin
      .from("outcomes")
      .select(`
        outcome,
        pnl_percent,
        connection_id,
        connections:connection_id (
          confidence
        )
      `);

    const brackets: Record<string, { wins: number; losses: number; neutral: number; no_action: number; total_pnl: number; count: number }> = {
      "90-100": { wins: 0, losses: 0, neutral: 0, no_action: 0, total_pnl: 0, count: 0 },
      "80-89": { wins: 0, losses: 0, neutral: 0, no_action: 0, total_pnl: 0, count: 0 },
      "70-79": { wins: 0, losses: 0, neutral: 0, no_action: 0, total_pnl: 0, count: 0 },
      "50-69": { wins: 0, losses: 0, neutral: 0, no_action: 0, total_pnl: 0, count: 0 },
      "0-49": { wins: 0, losses: 0, neutral: 0, no_action: 0, total_pnl: 0, count: 0 },
    };

    if (outcomes) {
      for (const row of outcomes) {
        const conn = row.connections as unknown as { confidence: number } | null;
        const confidence = conn?.confidence ?? 0;

        let bracket: string;
        if (confidence >= 90) bracket = "90-100";
        else if (confidence >= 80) bracket = "80-89";
        else if (confidence >= 70) bracket = "70-79";
        else if (confidence >= 50) bracket = "50-69";
        else bracket = "0-49";

        brackets[bracket].count++;
        if (row.outcome === "win") brackets[bracket].wins++;
        else if (row.outcome === "loss") brackets[bracket].losses++;
        else if (row.outcome === "neutral") brackets[bracket].neutral++;
        else brackets[bracket].no_action++;

        if (row.pnl_percent) brackets[bracket].total_pnl += row.pnl_percent;
      }
    }

    const winRateByBracket = Object.entries(brackets).map(([bracket, data]) => ({
      bracket,
      ...data,
      win_rate: data.count > 0 ? parseFloat(((data.wins / Math.max(1, data.wins + data.losses)) * 100).toFixed(1)) : 0,
      avg_pnl: data.count > 0 ? parseFloat((data.total_pnl / data.count).toFixed(2)) : 0,
    }));

    // ── 3. Top tickers mentioned (last 30 days) ────────────────────────
    const { data: tickerData } = await supabaseAdmin
      .from("enriched_events")
      .select("tickers")
      .gte("enriched_at", new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString());

    const tickerCounts: Record<string, number> = {};
    if (tickerData) {
      for (const row of tickerData) {
        if (row.tickers) {
          for (const ticker of row.tickers) {
            tickerCounts[ticker] = (tickerCounts[ticker] || 0) + 1;
          }
        }
      }
    }

    const topTickers = Object.entries(tickerCounts)
      .map(([ticker, count]) => ({ ticker, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 20);

    // ── 4. Event volume by day (last 14 days) ──────────────────────────
    const fourteenDaysAgo = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString();
    const { data: volumeData } = await supabaseAdmin
      .from("raw_events")
      .select("published_at, category")
      .gte("published_at", fourteenDaysAgo);

    const dailyVolume: Record<string, Record<string, number>> = {};
    if (volumeData) {
      for (const row of volumeData) {
        const day = row.published_at.slice(0, 10);
        if (!dailyVolume[day]) dailyVolume[day] = {};
        const cat = row.category || "other";
        dailyVolume[day][cat] = (dailyVolume[day][cat] || 0) + 1;
      }
    }

    const eventVolume = Object.entries(dailyVolume)
      .map(([date, categories]) => ({
        date,
        total: Object.values(categories).reduce((a, b) => a + b, 0),
        by_category: categories,
      }))
      .sort((a, b) => a.date.localeCompare(b.date));

    // ── 5. Overall stats ───────────────────────────────────────────────
    const { count: totalEvents } = await supabaseAdmin
      .from("raw_events")
      .select("*", { count: "exact", head: true });

    const { count: totalEnriched } = await supabaseAdmin
      .from("enriched_events")
      .select("*", { count: "exact", head: true });

    const { count: totalConnections } = await supabaseAdmin
      .from("connections")
      .select("*", { count: "exact", head: true });

    const { count: highConfSignals } = await supabaseAdmin
      .from("connections")
      .select("*", { count: "exact", head: true })
      .gte("confidence", 70);

    // ── 6. Connections per sector pair ──────────────────────────────────
    const { data: connectionSectors } = await supabaseAdmin
      .from("connections")
      .select(`
        event_a:event_a_id (
          enriched_events ( sector )
        ),
        event_b:event_b_id (
          enriched_events ( sector )
        )
      `)
      .limit(200);

    const sectorPairCounts: Record<string, number> = {};
    if (connectionSectors) {
      for (const conn of connectionSectors) {
        const sectorA = ((conn.event_a as unknown as { enriched_events?: { sector: string }[] })?.enriched_events?.[0]?.sector) || "unknown";
        const sectorB = ((conn.event_b as unknown as { enriched_events?: { sector: string }[] })?.enriched_events?.[0]?.sector) || "unknown";
        const pairKey = [sectorA, sectorB].sort().join(" ↔ ");
        sectorPairCounts[pairKey] = (sectorPairCounts[pairKey] || 0) + 1;
      }
    }

    const sectorCorrelations = Object.entries(sectorPairCounts)
      .map(([pair, count]) => ({ pair, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 15);

    return Response.json({
      ok: true,
      elapsed_ms: Date.now() - startTime,
      stats: {
        total_events: totalEvents ?? 0,
        total_enriched: totalEnriched ?? 0,
        total_connections: totalConnections ?? 0,
        high_confidence_signals: highConfSignals ?? 0,
      },
      fear_greed: {
        score: fearGreedScore,
        label: fearGreedLabel,
        sentiment_component: parseFloat(((clampedSentiment + 1) / 2 * 100).toFixed(1)),
        bullish_ratio: parseFloat((bullishRatio * 100).toFixed(1)),
      },
      sector_sentiment: sectorSentimentSummary,
      win_rate_by_bracket: winRateByBracket,
      top_tickers: topTickers,
      event_volume: eventVolume,
      sector_correlations: sectorCorrelations,
    });
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}
