"use client";

import { useEffect, useState, useCallback } from "react";
import Link from "next/link";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface EnrichedData {
  id: string;
  tickers: string[];
  sector: string;
  sentiment_score: number;
  impact_score?: number;
  category: string;
  summary: string;
  enriched_at: string;
}

interface RawEvent {
  id: string;
  source: string;
  category: string;
  headline: string;
  body: string | null;
  url: string | null;
  meta: Record<string, unknown>;
  published_at: string;
  ingested_at: string;
  enriched_events?: EnrichedData[];
}

interface OutcomeData {
  id: string;
  acted_on: boolean;
  outcome: "win" | "loss" | "neutral" | "no_action" | "pending";
  notes: string | null;
  pnl_percent: number | null;
  updated_at: string;
}

interface SignalItem {
  id: string;
  event_a_id: string;
  event_b_id: string;
  similarity_score: number;
  confidence: number;
  mechanism: string;
  instruments_affected: string[];
  deep_writeup: string | null;
  predicted_direction?: string | null;
  predicted_timeframe?: string | null;
  created_at: string;
  event_a?: {
    headline: string;
    published_at: string;
    source: string;
    category: string;
    enriched_events?: { summary: string; sentiment_score: number; tickers: string[] }[];
  };
  event_b?: {
    headline: string;
    published_at: string;
    source: string;
    category: string;
    enriched_events?: { summary: string; sentiment_score: number; tickers: string[] }[];
  };
  outcomes?: OutcomeData[];
}

interface GainerNewsItem {
  headline: string;
  body: string | null;
  url: string | null;
  source: string;
  feed_name: string | null;
  published_at: string;
  sentiment_score: number | null;
}

interface GainerStock {
  symbol: string;
  name: string;
  last_price: number;
  prev_close: number;
  change_pct: number;
  volume: number;
  high: number | null;
  low: number | null;
  open: number | null;
  event_type: string;
  published_at: string;
  related_news: GainerNewsItem[];
}

interface Narrative {
  id: string;
  title: string;
  summary: string;
  sector: string;
  status: "active" | "dormant" | "resolved";
  tickers: string[];
  event_ids: string[];
  created_at: string;
  updated_at: string;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function timeAgo(dateStr: string): string {
  const now = Date.now();
  const then = new Date(dateStr).getTime();
  const diffMs = now - then;
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

function getSourceStyle(source: string): { bg: string; text: string; label: string } {
  switch (source) {
    case "rss":
      return { bg: "bg-blue-500/15 border-blue-500/30", text: "text-blue-400", label: "NEWS" };
    case "delta_exchange":
      return { bg: "bg-amber-500/15 border-amber-500/30", text: "text-amber-400", label: "DELTA" };
    case "coingecko":
      return { bg: "bg-emerald-500/15 border-emerald-500/30", text: "text-emerald-400", label: "GECKO" };
    case "eia":
      return { bg: "bg-green-500/15 border-green-500/30", text: "text-green-400", label: "EIA" };
    case "gold_api":
      return { bg: "bg-yellow-500/15 border-yellow-500/30", text: "text-yellow-400", label: "GOLD API" };
    case "fred_api":
      return { bg: "bg-sky-500/15 border-sky-500/30", text: "text-sky-400", label: "FRED" };
    case "newsapi":
      return { bg: "bg-indigo-500/15 border-indigo-500/30", text: "text-indigo-400", label: "NEWS" };
    case "upstox":
      return { bg: "bg-violet-500/15 border-violet-500/30", text: "text-violet-400", label: "UPSTOX" };
    default:
      return { bg: "bg-slate-500/15 border-slate-500/30", text: "text-slate-400", label: source.toUpperCase() };
  }
}

function getSectorStyle(category: string): { emoji: string; color: string; label: string } {
  if (category === "crypto") return { emoji: "₿", color: "text-amber-400", label: "Crypto" };
  if (category === "gold") return { emoji: "🥇", color: "text-yellow-400", label: "Gold" };
  if (category === "silver") return { emoji: "🥈", color: "text-gray-300", label: "Silver" };
  if (category === "precious_metals") return { emoji: "✨", color: "text-yellow-300", label: "Precious Metals" };
  if (category === "crude_oil") return { emoji: "🛢️", color: "text-orange-400", label: "Crude Oil" };
  if (category === "natural_gas") return { emoji: "🔥", color: "text-sky-400", label: "Natural Gas" };
  if (category === "equities" || category === "equities_india") return { emoji: "📈", color: "text-emerald-400", label: "Equities" };
  if (category === "macro") return { emoji: "🏛️", color: "text-sky-300", label: "Macro" };
  if (category === "forex") return { emoji: "💱", color: "text-indigo-400", label: "Forex" };
  if (category === "global_indices") return { emoji: "🌐", color: "text-blue-400", label: "Global Indices" };
  if (category === "india_macro") return { emoji: "🇮🇳", color: "text-orange-300", label: "India Macro" };
  if (category === "economic_calendar") return { emoji: "📅", color: "text-violet-400", label: "Economic Calendar" };
  return { emoji: "📊", color: "text-slate-400", label: category.replace("_", " ") };
}

// Market Overview ticker type
interface MarketTicker {
  ticker: string;
  name: string;
  value: number;
  changePct: number;
  unit: string;
  category: string;
}

function getEventTypeIcon(meta: Record<string, unknown>): string {
  const t = meta?.event_type as string;
  if (t === "price_move") return meta?.direction === "Breakout" || meta?.direction === "Rally" ? "📈" : "📉";
  if (t === "volume_spike") return "🔥";
  if (t === "oi_change") return "📊";
  if (t === "funding_extreme") return parseFloat(String(meta?.funding_rate ?? 0)) > 0 ? "🟢" : "🔴";
  if (t === "ratio_extreme") return "⚖️";
  return "📋";
}

function isNewsEvent(evt: RawEvent): boolean {
  if (evt.source === "rss" || evt.source === "newsapi") return true;
  // Upstox equity news articles also count as news
  const meta = evt.meta as Record<string, unknown>;
  if (evt.source === "upstox" && meta?.event_type === "news") return true;
  return false;
}

function isBaselineEvent(evt: RawEvent): boolean {
  const meta = evt.meta as Record<string, unknown>;
  // Gold/silver baselines are useful price snapshots — keep them visible
  if (evt.source === "gold_api" || evt.source === "fred_api") return false;
  return meta?.event_type === "baseline";
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export default function Dashboard() {
  const [activeTab, setActiveTab] = useState<"signals" | "feed" | "watchlist" | "history" | "ask" | "narratives">("feed");
  const [sectorFilter, setSectorFilter] = useState<string>("all");
  const [selectedWatchlistTicker, setSelectedWatchlistTicker] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");

  const [events, setEvents] = useState<RawEvent[]>([]);
  const [signals, setSignals] = useState<SignalItem[]>([]);
  const [narratives, setNarratives] = useState<Narrative[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedSignal, setSelectedSignal] = useState<SignalItem | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const [editingOutcomeId, setEditingOutcomeId] = useState<string | null>(null);
  const [outcomeForm, setOutcomeForm] = useState<{
    acted_on: boolean;
    outcome: string;
    notes: string;
    pnl_percent: string;
  }>({ acted_on: false, outcome: "no_action", notes: "", pnl_percent: "" });

  const [allGainers, setAllGainers] = useState<GainerStock[]>([]);
  const [foGainers, setFoGainers] = useState<GainerStock[]>([]);
  const [gainersTab, setGainersTab] = useState<"all" | "fo">("all");
  const [expandedGainer, setExpandedGainer] = useState<string | null>(null);
  const [gainersLoading, setGainersLoading] = useState(false);
  const [marketTickers, setMarketTickers] = useState<MarketTicker[]>([]);
  const [watchlistTickers, setWatchlistTickers] = useState<{ ticker: string; name: string }[]>([]);
  const [newWatchlistTicker, setNewWatchlistTicker] = useState("");
  const [showMorningBrief, setShowMorningBrief] = useState(false);
  const [dailyBrief, setDailyBrief] = useState<{ brief_date: string; content: string; } | null>(null);
  const [insights, setInsights] = useState<{ type: string; content: string; }[]>([]);

  // Phase 1: Fear & Greed + Sector Heatmap
  const [fearGreed, setFearGreed] = useState<{ score: number; label: string; sentiment_component: number; bullish_ratio: number } | null>(null);
  const [sectorSentiment, setSectorSentiment] = useState<{ 
    sector: string; 
    avg_sentiment: number; 
    event_count: number; 
    bullish: number; 
    bearish: number; 
    neutral: number; 
    bullish_pct: number;
    momentum?: number;
    trend?: string;
    trendFlipped?: boolean;
  }[]>([]);

  // Ask AI Chat state
  const [chatMessages, setChatMessages] = useState<{ role: "user" | "assistant"; content: string; context?: { events_used: number; signals_used: number; macro_indicators: number }; elapsed_ms?: number }[]>([]);
  const [chatInput, setChatInput] = useState("");
  const [chatLoading, setChatLoading] = useState(false);
  const [chatSuggestions] = useState([
    "Why is gold moving today?",
    "What's the connection between oil prices and INR?",
    "Summarize crypto sentiment this week",
    "What are the biggest risks right now?",
    "Which sectors are most bullish today?",
    "Explain the impact of Fed rate decisions on metals",
  ]);

  // Why? Explainer state
  const [explanations, setExplanations] = useState<Record<string, string>>({});
  const [explainLoading, setExplainLoading] = useState<Record<string, boolean>>({});

  const fetchData = useCallback(async () => {
    try {
      setLoading(true);

      // Build events URL with sector-specific category filtering
      let eventsUrl = "/api/events?limit=100";
      if (sectorFilter === "metals") {
        eventsUrl = "/api/events?limit=100&categories=gold,silver,precious_metals,macro";
      } else if (sectorFilter === "energy") {
        eventsUrl = "/api/events?limit=100&categories=crude_oil,natural_gas,commodities";
      } else if (sectorFilter === "crypto") {
        eventsUrl = "/api/events?limit=100&category=crypto";
      } else if (sectorFilter === "equities") {
        eventsUrl = "/api/events?limit=100&categories=equities,equities_india";
      } else if (sectorFilter === "macro") {
        eventsUrl = "/api/events?limit=100&categories=macro,forex,global_indices,economic_calendar";
      } else if (sectorFilter === "india_macro") {
        eventsUrl = "/api/events?limit=100&category=india_macro";
      }

      const [eventsRes, signalsRes, narrativesRes] = await Promise.all([
        fetch(eventsUrl),
        fetch("/api/signals?limit=50"),
        fetch("/api/narratives"),
      ]);
      const eventsData = await eventsRes.json();
      const signalsData = await signalsRes.json();
      const narrativesData = await narrativesRes.json();
      if (eventsData.events) setEvents(eventsData.events);
      if (signalsData.signals) setSignals(signalsData.signals);
      if (narrativesData.narratives) setNarratives(narrativesData.narratives);

      // Fetch top gainers when equities filter is active
      if (sectorFilter === "equities") {
        setGainersLoading(true);
        try {
          const gainersRes = await fetch("/api/top-gainers");
          const gainersData = await gainersRes.json();
          if (gainersData.all_gainers) setAllGainers(gainersData.all_gainers);
          if (gainersData.fo_gainers) setFoGainers(gainersData.fo_gainers);
        } catch (gErr) {
          console.error("Failed to load top gainers", gErr);
        } finally {
          setGainersLoading(false);
        }
      } else {
        setAllGainers([]);
        setFoGainers([]);
      }

      // Fetch market overview tickers from macro_snapshots
      try {
        const overviewRes = await fetch("/api/market-overview");
        const overviewData = await overviewRes.json();
        if (overviewData.tickers) setMarketTickers(overviewData.tickers);
      } catch (oErr) {
        console.error("Failed to load market overview", oErr);
      }

      // Fetch dynamic watchlist
      try {
        const wlRes = await fetch("/api/watchlist");
        const wlData = await wlRes.json();
        if (wlData.watchlist) {
          setWatchlistTickers(wlData.watchlist);
        }
      } catch (wlErr) {
        console.error("Failed to load watchlist", wlErr);
      }

      // Fetch Fear & Greed + sector sentiment for heatmap
      try {
        const analyticsRes = await fetch("/api/analytics");
        const analyticsData = await analyticsRes.json();
        if (analyticsData.ok) {
          if (analyticsData.fear_greed) setFearGreed(analyticsData.fear_greed);
          if (analyticsData.sector_sentiment) setSectorSentiment(analyticsData.sector_sentiment);
        }
      } catch (aErr) {
        console.error("Failed to load analytics", aErr);
      }

      // Fetch Morning Brief
      try {
        const briefRes = await fetch("/api/daily-brief");
        const briefData = await briefRes.json();
        if (briefData.brief) {
          setDailyBrief(briefData.brief);
        }
      } catch (bErr) {
        console.error("Failed to load daily brief", bErr);
      }

      // Fetch AI Insights
      try {
        const insightsRes = await fetch("/api/insights");
        const insightsData = await insightsRes.json();
        if (insightsData.insights) {
          setInsights(insightsData.insights);
        }
      } catch (iErr) {
        console.error("Failed to load insights", iErr);
      }

      setLastUpdated(new Date());
    } catch (err) {
      console.error("Failed to load dashboard data", err);
    } finally {
      setLoading(false);
    }
  }, [sectorFilter]);

  useEffect(() => {
    fetchData();
    const interval = setInterval(fetchData, 30000);
    return () => clearInterval(interval);
  }, [fetchData]);

  const saveOutcome = async (connectionId: string) => {
    try {
      const res = await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ connection_id: connectionId, ...outcomeForm }),
      });
      if (res.ok) {
        setEditingOutcomeId(null);
        fetchData();
      }
    } catch (err) {
      console.error("Failed to save feedback", err);
    }
  };

  // ── Watchlist handlers ──
  const handleAddWatchlist = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newWatchlistTicker.trim()) return;
    try {
      const res = await fetch("/api/watchlist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ticker: newWatchlistTicker.trim() }),
      });
      if (res.ok) {
        setNewWatchlistTicker("");
        fetchData();
      }
    } catch (err) {
      console.error("Failed to add to watchlist", err);
    }
  };

  const handleRemoveWatchlist = async (ticker: string) => {
    try {
      const res = await fetch(`/api/watchlist?ticker=${encodeURIComponent(ticker)}`, {
        method: "DELETE",
      });
      if (res.ok) {
        if (selectedWatchlistTicker === ticker) setSelectedWatchlistTicker(null);
        fetchData();
      }
    } catch (err) {
      console.error("Failed to remove from watchlist", err);
    }
  };

  // ── Ask AI Chat Handler ──
  const sendChat = async (overrideQuestion?: string) => {
    const question = overrideQuestion || chatInput.trim();
    if (!question || chatLoading) return;

    const userMsg = { role: "user" as const, content: question };
    setChatMessages(prev => [...prev, userMsg]);
    setChatInput("");
    setChatLoading(true);

    try {
      const historyForApi = chatMessages.slice(-8).map(m => ({
        role: m.role,
        content: m.content,
      }));

      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question, history: historyForApi }),
      });

      const data = await res.json();

      if (data.ok && data.answer) {
        setChatMessages(prev => [...prev, {
          role: "assistant",
          content: data.answer,
          context: data.context,
          elapsed_ms: data.elapsed_ms,
        }]);
      } else {
        setChatMessages(prev => [...prev, {
          role: "assistant",
          content: `⚠️ Error: ${data.error || "Failed to get response"}`,
        }]);
      }
    } catch (err) {
      setChatMessages(prev => [...prev, {
        role: "assistant",
        content: `⚠️ Network error: ${err instanceof Error ? err.message : "Unknown error"}`,
      }]);
    } finally {
      setChatLoading(false);
    }
  };

  // ── Why? Explainer Handler ──
  const explainEvent = async (event: RawEvent) => {
    const eventId = event.id;
    
    // Toggle: if already shown, hide it
    if (explanations[eventId]) {
      setExplanations(prev => {
        const next = { ...prev };
        delete next[eventId];
        return next;
      });
      return;
    }

    setExplainLoading(prev => ({ ...prev, [eventId]: true }));

    try {
      const enriched = event.enriched_events?.[0];
      const res = await fetch("/api/explain", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          event_id: eventId,
          headline: event.headline,
          summary: enriched?.summary,
          tickers: enriched?.tickers,
          sector: enriched?.sector,
        }),
      });

      const data = await res.json();
      if (data.ok && data.explanation) {
        setExplanations(prev => ({ ...prev, [eventId]: data.explanation }));
      } else {
        setExplanations(prev => ({ ...prev, [eventId]: `Unable to generate explanation: ${data.error || "Unknown error"}` }));
      }
    } catch (err) {
      setExplanations(prev => ({ ...prev, [eventId]: `Error: ${err instanceof Error ? err.message : "Network error"}` }));
    } finally {
      setExplainLoading(prev => ({ ...prev, [eventId]: false }));
    }
  };

  // ── Filtered data ──

  const displayEvents = events.filter((e) => !isBaselineEvent(e));

  const sectorFiltered = displayEvents.filter((e) => {
    if (sectorFilter === "all") return true;
    if (sectorFilter === "metals") {
      return (
        e.category === "gold" ||
        e.category === "silver" ||
        e.category === "precious_metals"
      );
    }
    if (sectorFilter === "energy") {
      return (
        e.category === "crude_oil" ||
        e.category === "natural_gas" ||
        e.category === "commodities"
      );
    }
    if (sectorFilter === "equities") {
      return e.category === "equities" || e.category === "equities_india";
    }
    if (sectorFilter === "macro") {
      return (
        e.category === "macro" ||
        e.category === "forex" ||
        e.category === "global_indices" ||
        e.category === "economic_calendar"
      );
    }
    if (sectorFilter === "india_macro") {
      return e.category === "india_macro";
    }
    return e.category === sectorFilter;
  });

  const searchFiltered = sectorFiltered.filter((e) => {
    if (!searchQuery) return true;
    const q = searchQuery.toLowerCase();
    return (
      e.headline?.toLowerCase().includes(q) ||
      e.enriched_events?.[0]?.summary?.toLowerCase().includes(q) ||
      e.body?.toLowerCase().includes(q)
    );
  });

  const impactFiltered = searchFiltered; // Removed impact filtering as per user request

  const newsEvents = impactFiltered.filter(isNewsEvent);
  const marketEvents = impactFiltered.filter((e) => !isNewsEvent(e));

  const highConfidenceSignals = signals.filter((s) => s.confidence >= 70);

  const watchlistSignals = signals.filter((s) => {
    if (!s.instruments_affected) return false;

    // Convert current watchlist to a Set of uppercase tickers for fast lookup
    const activeWatchlistSet = new Set(watchlistTickers.map(t => t.ticker.toUpperCase()));

    // Check if the signal affects any ticker in the user's watchlist
    const affectsWatchlist = s.instruments_affected.some(i => activeWatchlistSet.has(i.toUpperCase()));
    if (!affectsWatchlist) return false;

    // If a specific ticker is selected, filter by that. Otherwise show all in watchlist.
    if (selectedWatchlistTicker) {
      return s.instruments_affected.some((i) => i.toUpperCase() === selectedWatchlistTicker.toUpperCase());
    }
    return true;
  });

  // ── Sentiment badge ──
  const sentimentBadge = (score?: number) => {
    if (score === undefined || score === null) return null;
    if (score > 0.2)
      return (
        <span className="px-2 py-0.5 text-[10px] font-bold rounded-full bg-emerald-500/15 text-emerald-400 border border-emerald-500/25">
          ▲ Bullish
        </span>
      );
    if (score < -0.2)
      return (
        <span className="px-2 py-0.5 text-[10px] font-bold rounded-full bg-rose-500/15 text-rose-400 border border-rose-500/25">
          ▼ Bearish
        </span>
      );
    return (
      <span className="px-2 py-0.5 text-[10px] font-bold rounded-full bg-slate-500/15 text-slate-400 border border-slate-500/25">
        — Neutral
      </span>
    );
  };

  // ── Confidence bar ──
  const confidenceBar = (confidence: number) => {
    const color =
      confidence >= 85
        ? "bg-gradient-to-r from-rose-500 to-orange-400"
        : confidence >= 70
          ? "bg-gradient-to-r from-cyan-500 to-blue-400"
          : "bg-slate-600";
    return (
      <div className="flex items-center gap-2">
        <div className="w-20 h-1.5 bg-slate-800 rounded-full overflow-hidden">
          <div className={`h-full rounded-full ${color}`} style={{ width: `${confidence}%` }} />
        </div>
        <span
          className={`text-xs font-mono font-bold ${confidence >= 85 ? "text-rose-400" : confidence >= 70 ? "text-cyan-400" : "text-slate-400"
            }`}
        >
          {confidence}%
        </span>
      </div>
    );
  };

  function getOutletStyle(feedName?: string): { bg: string; text: string; border: string; label: string } {
    const f = (feedName || "").toLowerCase();
    if (f.includes("coindesk")) {
      return { bg: "bg-sky-500/15", text: "text-sky-400", border: "border-sky-500/30", label: "COINDESK" };
    }
    if (f.includes("cointelegraph")) {
      return { bg: "bg-amber-500/15", text: "text-amber-400", border: "border-amber-500/30", label: "COINTELEGRAPH" };
    }
    if (f.includes("decrypt")) {
      return { bg: "bg-emerald-500/15", text: "text-emerald-400", border: "border-emerald-500/30", label: "DECRYPT" };
    }
    if (f.includes("cryptoslate")) {
      return { bg: "bg-purple-500/15", text: "text-purple-400", border: "border-purple-500/30", label: "CRYPTOSLATE" };
    }
    if (f.includes("bitcoin magazine") || f.includes("bitcoin")) {
      return { bg: "bg-orange-500/15", text: "text-orange-400", border: "border-orange-500/30", label: "BTC MAGAZINE" };
    }
    if (f.includes("oilprice")) {
      return { bg: "bg-orange-500/15", text: "text-orange-400", border: "border-orange-500/30", label: "OILPRICE.COM" };
    }
    if (f.includes("rigzone")) {
      return { bg: "bg-cyan-500/15", text: "text-cyan-400", border: "border-cyan-500/30", label: "RIGZONE" };
    }
    if (f.includes("mining")) {
      return { bg: "bg-yellow-500/15", text: "text-yellow-400", border: "border-yellow-500/30", label: "MINING.COM" };
    }
    if (f.includes("kitco")) {
      return { bg: "bg-yellow-500/15", text: "text-yellow-300", border: "border-yellow-500/30", label: "KITCO" };
    }
    if (f.includes("goldseek")) {
      return { bg: "bg-amber-500/15", text: "text-amber-300", border: "border-amber-500/30", label: "GOLDSEEK" };
    }
    if (f.includes("bullionstar")) {
      return { bg: "bg-yellow-600/15", text: "text-yellow-400", border: "border-yellow-600/30", label: "BULLIONSTAR" };
    }
    // Indian financial news outlets
    if (f.includes("economic times") || f.includes("et stocks") || f.includes("et market")) {
      return { bg: "bg-rose-500/15", text: "text-rose-400", border: "border-rose-500/30", label: "ECONOMIC TIMES" };
    }
    if (f.includes("livemint") || f.includes("mint")) {
      return { bg: "bg-teal-500/15", text: "text-teal-400", border: "border-teal-500/30", label: "LIVEMINT" };
    }
    if (f.includes("business standard")) {
      return { bg: "bg-red-500/15", text: "text-red-400", border: "border-red-500/30", label: "BIZ STANDARD" };
    }
    if (f.includes("upstox") || f.includes("equit")) {
      return { bg: "bg-violet-500/15", text: "text-violet-400", border: "border-violet-500/30", label: "UPSTOX" };
    }
    if (f.includes("goodreturns")) {
      return { bg: "bg-orange-500/15", text: "text-orange-400", border: "border-orange-500/30", label: "GOODRETURNS" };
    }
    if (f.includes("investing.com")) {
      return { bg: "bg-emerald-500/15", text: "text-emerald-400", border: "border-emerald-500/30", label: "INVESTING.COM" };
    }
    if (f.includes("seekingalpha")) {
      return { bg: "bg-sky-500/15", text: "text-sky-400", border: "border-sky-500/30", label: "SEEKING ALPHA" };
    }
    return { bg: "bg-blue-500/15", text: "text-blue-400", border: "border-blue-500/30", label: feedName?.toUpperCase() || "NEWS" };
  }

  // ── Event card (shared) ──
  const renderNewsCard = (evt: RawEvent) => {
    const enrichment = evt.enriched_events?.[0];
    const meta = (evt.meta || {}) as Record<string, unknown>;
    const feedName = (meta.feed_name as string) || (meta.instrument_name as string) || (evt.source === "upstox" ? "Equities" : "Crypto News");
    const author = meta.author as string | undefined;
    const tags = (meta.tags as string[]) || [];
    const outlet = getOutletStyle(feedName);
    let impactBadge = null;
    if (enrichment && enrichment.impact_score) {
      if (enrichment.impact_score >= 8) {
        impactBadge = <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-rose-500/20 text-rose-400 border border-rose-500/30">🔴 HIGH IMPACT</span>;
      } else if (enrichment.impact_score >= 5) {
        impactBadge = <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-amber-500/20 text-amber-400 border border-amber-500/30">🟡 MEDIUM</span>;
      } else {
        impactBadge = <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-slate-500/20 text-slate-400 border border-slate-500/30">⚪ LOW</span>;
      }
    }

    return (
      <article
        key={evt.id}
        className="glass-panel glass-panel-hover rounded-xl p-4 border border-white/8 space-y-2.5 transition-all"
      >
        {/* Top meta row: Outlet brand badge, author, time, sentiment */}
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <span
              className={`px-2 py-0.5 text-[9px] font-mono font-bold uppercase rounded-md border ${outlet.bg} ${outlet.text} ${outlet.border}`}
            >
              {outlet.label}
            </span>
            {author && (
              <span className="text-[10px] text-slate-400 font-medium">
                by {author}
              </span>
            )}
            <span className="text-[10px] text-slate-500 font-mono">
              • {timeAgo(evt.published_at)}
            </span>
            {impactBadge}
          </div>
          {enrichment && sentimentBadge(enrichment.sentiment_score)}
        </div>

        {/* Headline: Clickable link */}
        <h3 className="text-[13px] sm:text-sm font-semibold text-slate-100 leading-snug">
          {evt.url ? (
            <a
              href={evt.url}
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-cyan-300 transition-colors inline-flex items-center gap-1 group"
            >
              <span>{evt.headline}</span>
              <span className="opacity-0 group-hover:opacity-100 text-xs text-cyan-400 transition-opacity">↗</span>
            </a>
          ) : (
            evt.headline
          )}
        </h3>

        {/* What Media Says / Article Excerpt */}
        {evt.body && (
          <p className="text-[12px] text-slate-300/85 leading-relaxed border-l-2 border-slate-700/60 pl-2.5">
            {evt.body}
          </p>
        )}

        {/* AI Analysis Box (if enriched) */}
        {enrichment?.summary && (
          <div className="p-2.5 rounded-lg bg-cyan-950/40 border border-cyan-500/20 text-[11px] text-cyan-200/90 leading-relaxed">
            <span className="font-bold text-cyan-400 text-[9px] font-mono uppercase mr-1">
              💡 AI Significance:
            </span>
            {enrichment.summary}
          </div>
        )}

        {/* Tags / Topics & Read Full Link */}
        <div className="flex items-center justify-between gap-2 pt-1 border-t border-white/5 flex-wrap">
          <div className="flex items-center gap-1.5 flex-wrap">
            {tags.slice(0, 3).map((tag) => (
              <span
                key={tag}
                className="px-1.5 py-0.5 text-[9px] font-mono text-slate-400 bg-slate-800/80 rounded border border-white/5"
              >
                #{tag}
              </span>
            ))}
            {enrichment?.tickers?.slice(0, 3).map((t) => (
              <span
                key={t}
                className="px-1.5 py-0.5 text-[9px] font-mono font-bold text-amber-400 bg-amber-500/10 rounded border border-amber-500/20"
              >
                ${t}
              </span>
            ))}
          </div>

          <div className="flex items-center gap-3">
            <button
              onClick={() => explainEvent(evt)}
              disabled={explainLoading[evt.id]}
              className="text-[11px] font-semibold text-purple-400 hover:text-purple-300 transition-colors flex items-center gap-1 cursor-pointer disabled:opacity-50"
            >
              {explainLoading[evt.id] ? (
                <span className="w-3 h-3 border-2 border-purple-400/30 border-t-purple-400 rounded-full animate-spin inline-block"></span>
              ) : (
                "🧠"
              )}
              Why?
            </button>
            {evt.url && (
              <a
                href={evt.url}
                target="_blank"
                rel="noopener noreferrer"
                className="text-[11px] font-medium text-cyan-400 hover:text-cyan-300 transition-colors"
              >
                Read full article →
              </a>
            )}
          </div>
        </div>
        
        {/* Why? Explanation Display */}
        {explanations[evt.id] && (
          <div className="mt-2 p-3 rounded-lg bg-gradient-to-br from-purple-900/40 to-slate-900/80 border border-purple-500/20 relative animate-in fade-in slide-in-from-top-2 duration-300">
            <button 
              onClick={() => explainEvent(evt)}
              className="absolute top-2 right-2 text-slate-500 hover:text-slate-300 cursor-pointer"
            >
              ✕
            </button>
            <div className="flex items-center gap-1.5 mb-1.5">
              <span className="text-sm">🧠</span>
              <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-purple-400">Why this matters</span>
            </div>
            <p className="text-[11.5px] text-slate-200 leading-relaxed font-medium">
              {explanations[evt.id]}
            </p>
          </div>
        )}
      </article>
    );
  };


  const renderMarketCard = (evt: RawEvent) => {
    const src = getSourceStyle(evt.source);
    const enrichment = evt.enriched_events?.[0];
    const icon = getEventTypeIcon(evt.meta);
    const sector = getSectorStyle(evt.category);
    const eventType = (evt.meta as Record<string, unknown>)?.event_type as string;
    let impactBadge = null;
    if (enrichment && enrichment.impact_score) {
      if (enrichment.impact_score >= 8) {
        impactBadge = <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-rose-500/20 text-rose-400 border border-rose-500/30">🔴 HIGH IMPACT</span>;
      } else if (enrichment.impact_score >= 5) {
        impactBadge = <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-amber-500/20 text-amber-400 border border-amber-500/30">🟡 MEDIUM</span>;
      } else {
        impactBadge = <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-slate-500/20 text-slate-400 border border-slate-500/30">⚪ LOW</span>;
      }
    }

    return (
      <div
        key={evt.id}
        className="glass-panel glass-panel-hover rounded-lg p-3.5 border border-white/5 space-y-2"
      >
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-sm">{icon}</span>
            <span
              className={`px-1.5 py-0.5 text-[9px] font-mono font-bold uppercase rounded border ${src.bg} ${src.text}`}
            >
              {src.label}
            </span>
            <span className={`text-[9px] font-mono uppercase ${sector.color}`}>
              {sector.label}
            </span>
            {eventType && eventType !== "baseline" && (
              <span className="px-1.5 py-0.5 text-[9px] font-mono uppercase rounded bg-purple-500/10 text-purple-400 border border-purple-500/20">
                {eventType.replace("_", " ")}
              </span>
            )}
            {impactBadge}
          </div>
          <span className="text-[10px] text-slate-500">{timeAgo(evt.published_at)}</span>
        </div>

        <h3 className="text-[13px] font-semibold text-slate-100 leading-snug">{evt.headline}</h3>

        {evt.body && (
          <p className="text-[11px] text-slate-400 leading-relaxed">{evt.body}</p>
        )}

        {enrichment?.summary && (
          <p className="text-[11px] text-cyan-300/80 leading-relaxed">
            <span className="font-mono text-[9px] text-cyan-500 mr-1">AI:</span>
            {enrichment.summary}
          </p>
        )}

        <div className="flex items-center justify-between gap-2 pt-0.5">
          <div className="flex items-center gap-2 flex-wrap">
            {enrichment && sentimentBadge(enrichment.sentiment_score)}
            {enrichment?.tickers?.map((t) => (
              <span
                key={t}
                className="px-1.5 py-0.5 text-[9px] font-mono font-bold bg-amber-500/10 text-amber-400 rounded border border-amber-500/20"
              >
                ${t}
              </span>
            ))}
          </div>
          
          <button
            onClick={() => explainEvent(evt)}
            disabled={explainLoading[evt.id]}
            className="text-[11px] font-semibold text-purple-400 hover:text-purple-300 transition-colors flex items-center gap-1 cursor-pointer disabled:opacity-50"
          >
            {explainLoading[evt.id] ? (
              <span className="w-3 h-3 border-2 border-purple-400/30 border-t-purple-400 rounded-full animate-spin inline-block"></span>
            ) : (
              "🧠"
            )}
            Why?
          </button>
        </div>

        {/* Why? Explanation Display */}
        {explanations[evt.id] && (
          <div className="mt-2 p-3 rounded-lg bg-gradient-to-br from-purple-900/40 to-slate-900/80 border border-purple-500/20 relative animate-in fade-in slide-in-from-top-2 duration-300">
            <button 
              onClick={() => explainEvent(evt)}
              className="absolute top-2 right-2 text-slate-500 hover:text-slate-300 cursor-pointer"
            >
              ✕
            </button>
            <div className="flex items-center gap-1.5 mb-1.5">
              <span className="text-sm">🧠</span>
              <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-purple-400">Why this matters</span>
            </div>
            <p className="text-[11.5px] text-slate-200 leading-relaxed font-medium">
              {explanations[evt.id]}
            </p>
          </div>
        )}
      </div>
    );
  };

  // ── Render ──
  return (
    <div className="min-h-screen bg-[#090d16] text-slate-100 flex flex-col selection:bg-cyan-500/30">
      {/* ═══ HEADER ═══ */}
      <header className="border-b border-white/10 bg-[#0c1222]/80 backdrop-blur sticky top-0 z-40 px-4 md:px-6 py-3">
        <div className="max-w-[1400px] mx-auto flex flex-col md:flex-row items-start md:items-center justify-between gap-3 md:gap-4">
          <div className="flex items-center justify-between w-full md:w-auto gap-3">
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-lg bg-gradient-to-tr from-cyan-600 to-emerald-400 flex items-center justify-center shadow-lg shadow-cyan-500/20 font-mono font-bold text-slate-950 text-sm">
                NV
              </div>
              <div>
                <h1 className="text-sm font-bold tracking-tight text-white">Nexovue</h1>
                <p className="text-[10px] text-slate-500">AI Finance Intelligence Engine</p>
              </div>
            </div>
          </div>

          {/* ═══ FEAR & GREED GAUGE (inline) ═══ */}
          {fearGreed && (
            <div className="flex items-center gap-3 px-3 py-1.5 rounded-xl bg-slate-900/60 border border-white/8 animate-slide-in">
              {/* Mini SVG arc gauge */}
              <div className="relative w-11 h-11 flex-shrink-0">
                <svg viewBox="0 0 36 36" className="w-full h-full -rotate-90">
                  {/* Background arc */}
                  <circle cx="18" cy="18" r="14" fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth="3"
                    strokeDasharray="88" strokeDashoffset="0" strokeLinecap="round" />
                  {/* Filled arc */}
                  <circle cx="18" cy="18" r="14" fill="none"
                    stroke={
                      fearGreed.score <= 20 ? "#ef4444" :
                      fearGreed.score <= 40 ? "#f97316" :
                      fearGreed.score <= 60 ? "#eab308" :
                      fearGreed.score <= 80 ? "#84cc16" : "#22c55e"
                    }
                    strokeWidth="3"
                    strokeDasharray="88"
                    strokeDashoffset={88 - (88 * fearGreed.score / 100)}
                    strokeLinecap="round"
                    className="gauge-glow"
                    style={{
                      "--gauge-color": fearGreed.score <= 20 ? "rgba(239,68,68,0.5)" :
                        fearGreed.score <= 40 ? "rgba(249,115,22,0.5)" :
                        fearGreed.score <= 60 ? "rgba(234,179,8,0.5)" :
                        fearGreed.score <= 80 ? "rgba(132,204,22,0.5)" : "rgba(34,197,94,0.5)",
                      animation: "gauge-fill 1.5s cubic-bezier(0.4, 0, 0.2, 1) forwards",
                    } as React.CSSProperties}
                  />
                </svg>
                <span className="absolute inset-0 flex items-center justify-center text-[11px] font-mono font-bold text-white">
                  {fearGreed.score}
                </span>
              </div>
              <div className="hidden sm:block">
                <div className="text-[9px] font-mono uppercase tracking-wider text-slate-500">Fear & Greed</div>
                <div className={`text-xs font-bold ${
                  fearGreed.score <= 20 ? "text-red-400" :
                  fearGreed.score <= 40 ? "text-orange-400" :
                  fearGreed.score <= 60 ? "text-yellow-400" :
                  fearGreed.score <= 80 ? "text-lime-400" : "text-green-400"
                }`}>
                  {fearGreed.label}
                </div>
              </div>
            </div>
          )}

          <div className="flex items-center gap-3">
            <Link
              href="/analytics"
              className="px-3 py-1.5 bg-cyan-500/10 hover:bg-cyan-500/20 text-cyan-400 border border-cyan-500/30 rounded text-[11px] font-bold font-mono transition flex items-center gap-2"
            >
              <span>📊</span> Analytics
            </Link>
          </div>
        </div>

        {/* Live Status Indicator */}
        {lastUpdated && (
          <div className="max-w-[1400px] mx-auto mt-2 px-3 py-1.5 bg-emerald-950/40 border border-emerald-500/20 rounded text-[10px] text-emerald-400/80 font-mono flex items-center justify-between">
            <span>🔄 Auto-scanning · Last refresh: {timeAgo(lastUpdated.toISOString())}</span>
            <span className="flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
              <span className="text-emerald-500/60">LIVE</span>
            </span>
          </div>
        )}
      </header>

      {/* ═══ PROACTIVE AI INSIGHTS BANNER ═══ */}
      {insights.length > 0 && (
        <div className="bg-gradient-to-r from-purple-900/40 via-indigo-900/30 to-slate-900 border-b border-purple-500/20 px-4 md:px-6 py-2">
          <div className="max-w-[1400px] mx-auto flex flex-col gap-1.5">
            {insights.map((insight, idx) => {
              const icon = insight.type === 'warning' ? '⚠️' : insight.type === 'opportunity' ? '🎯' : '🔮';
              const color = insight.type === 'warning' ? 'text-amber-400' : insight.type === 'opportunity' ? 'text-emerald-400' : 'text-purple-400';
              return (
                <div key={idx} className="flex items-start gap-2 animate-pulse-slow">
                  <span className="mt-0.5">{icon}</span>
                  <div>
                    <span className={`text-[10px] font-mono font-bold uppercase tracking-wider ${color}`}>
                      Nexovue {insight.type}:
                    </span>
                    <span className="text-xs text-slate-200 ml-2">{insight.content}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ═══ NAV + SEARCH ═══ */}
      <div className="border-b border-white/5 bg-[#0a0f1d] px-4 md:px-6 py-2">
        <div className="max-w-[1400px] mx-auto flex flex-col md:flex-row items-start md:items-center justify-between gap-3">
          <nav className="flex items-center gap-1 overflow-x-auto w-full md:w-auto pb-1 md:pb-0 scrollbar-hide">
            {[
              { key: "feed" as const, label: "Live Feed", count: displayEvents.length },
              { key: "signals" as const, label: "Signals", count: highConfidenceSignals.length },
              { key: "narratives" as const, label: "🧵 Narratives", count: narratives.filter(n => n.status === "active").length },
              { key: "ask" as const, label: "🧠 Ask AI" },
              { key: "watchlist" as const, label: "Watchlist", count: watchlistSignals.length },
              { key: "history" as const, label: "History", count: signals.length },
            ].map((tab) => (
              <button
                key={tab.key}
                onClick={() => setActiveTab(tab.key)}
                className={`px-3 py-1.5 text-[11px] font-semibold rounded-md transition cursor-pointer flex items-center gap-1.5 ${activeTab === tab.key
                  ? "bg-cyan-500/15 text-cyan-300 border border-cyan-500/30"
                  : "text-slate-500 hover:text-slate-300"
                  }`}
              >
                <span className="whitespace-nowrap">{tab.label}</span>
                {tab.count !== undefined && (
                  <span
                    className={`px-1.5 py-0.5 rounded-full text-[9px] font-mono ${activeTab === tab.key ? "bg-cyan-400/20 text-cyan-300" : "bg-slate-800 text-slate-500"
                      }`}
                  >
                    {tab.count}
                  </span>
                )}
              </button>
            ))}
          </nav>

          <input
            type="text"
            placeholder="Search events, tickers..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="bg-slate-900/80 border border-white/10 rounded-md px-3 py-1.5 md:py-1 text-xs text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-cyan-500/50 w-full md:w-56"
          />
        </div>
      </div>

      {/* ═══ MAIN ═══ */}
      <main className="max-w-[1400px] mx-auto w-full px-4 md:px-6 py-4 md:py-5 flex-1">
        {loading && events.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-24 gap-3 text-slate-500">
            <div className="w-8 h-8 border-2 border-cyan-400 border-t-transparent rounded-full animate-spin" />
            <p className="text-xs font-mono">Loading market intelligence...</p>
          </div>
        ) : (
          <>
            {/* ════════════ LIVE FEED (2-column) ════════════ */}
            {activeTab === "feed" && (
              <div className="space-y-4">
                {/* Sector Filters */}
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                  <div className="flex items-center gap-1.5 overflow-x-auto w-full md:w-auto pb-1 md:pb-0 scrollbar-hide">
                    {[
                      { key: "all", label: "All" },
                      { key: "crypto", label: "₿ Crypto" },
                      { key: "metals", label: "🥇 Gold / Silver" },
                      { key: "energy", label: "🛢️ Commodities" },
                      { key: "equities", label: "📈 Equities" },
                      { key: "macro", label: "🏛️ Macro / Forex" },
                      { key: "india_macro", label: "🇮🇳 India Economy" },
                    ].map((s) => (
                      <button
                        key={s.key}
                        onClick={() => setSectorFilter(s.key)}
                        className={`px-3 py-1 text-[11px] rounded-md font-medium transition cursor-pointer whitespace-nowrap ${sectorFilter === s.key
                          ? "bg-cyan-500/20 text-cyan-300 border border-cyan-500/40"
                          : "bg-slate-900/60 text-slate-500 hover:text-slate-300 border border-white/5"
                          }`}
                      >
                        {s.label}
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-3">
                    <label className="flex items-center gap-1.5 text-xs text-slate-400 cursor-pointer hover:text-slate-200 transition-colors">
                      <input
                        type="checkbox"
                        checked={showMorningBrief}
                        onChange={(e) => setShowMorningBrief(e.target.checked)}
                        className="rounded border-slate-700 bg-slate-800 text-indigo-500 focus:ring-indigo-500 focus:ring-offset-0"
                      />
                      <span>🌅 Show Morning Brief</span>
                    </label>
                    <span className="text-[10px] text-slate-600 font-mono hidden md:inline-block">
                      {newsEvents.length} news · {marketEvents.length} alerts
                    </span>
                  </div>
                </div>

                {/* ═══ DAILY MARKET BRIEF ═══ */}
                {dailyBrief && showMorningBrief && sectorFilter === "all" && !searchQuery && (
                  <div className="rounded-xl bg-gradient-to-br from-indigo-950/40 to-slate-900 border border-indigo-500/20 p-4 shadow-lg shadow-indigo-900/10">
                    <div className="flex items-center gap-2 mb-3">
                      <span className="text-xl">🌅</span>
                      <h2 className="text-sm font-bold text-indigo-300 font-mono tracking-wide uppercase">
                        Morning Market Briefing
                      </h2>
                      <span className="px-2 py-0.5 rounded-full bg-indigo-500/20 text-indigo-400 text-[10px] font-mono ml-auto">
                        {dailyBrief.brief_date}
                      </span>
                    </div>
                    <div className="prose prose-sm prose-invert prose-p:text-slate-300 prose-headings:text-indigo-200 prose-li:text-slate-300 prose-a:text-cyan-400 max-w-none text-xs leading-relaxed space-y-2" dangerouslySetInnerHTML={{ 
                      __html: dailyBrief.content
                        .replace(/### (.*)/g, '<h4 class="mt-4 mb-2 font-bold text-indigo-300 text-[11px] uppercase tracking-wider">$1</h4>')
                        .replace(/## (.*)/g, '<h3 class="mt-5 mb-2 font-bold text-indigo-400 text-xs border-b border-indigo-500/20 pb-1">$1</h3>')
                        .replace(/\*\*(.*?)\*\*/g, '<strong class="text-white">$1</strong>')
                        .replace(/\- (.*)/g, '<li class="ml-4 list-disc marker:text-indigo-500/50 mb-1">$1</li>') 
                        .replace(/\n/g, '<br />')
                    }} />
                  </div>
                )}

                {/* ═══ SCROLLING MARKET MARQUEE ═══ */}
                {marketTickers.length > 0 && (
                  <div className="marquee-container rounded-lg bg-slate-900/40 border border-white/5 py-1.5">
                    <div className="marquee-track gap-1">
                      {/* Duplicate tickers for infinite scroll effect */}
                      {[...marketTickers, ...marketTickers].map((t, idx) => {
                        const isUp = t.changePct >= 0;
                        const changeColor = t.changePct === 0 ? "text-slate-500" : isUp ? "text-emerald-400" : "text-rose-400";
                        const valueStr = t.unit === "%" ? `${t.value.toFixed(2)}%` : t.value >= 1000 ? t.value.toLocaleString("en-US", { maximumFractionDigits: 0 }) : t.value.toFixed(2);

                        return (
                          <div
                            key={`${t.ticker}-${idx}`}
                            className="flex items-center gap-1.5 px-3 py-0.5 whitespace-nowrap"
                          >
                            <span className="text-[9px] font-mono font-bold text-slate-400 uppercase">{t.ticker}</span>
                            <span className="text-[11px] font-mono font-bold text-white">{valueStr}</span>
                            {t.changePct !== 0 && (
                              <span className={`text-[9px] font-mono font-bold ${changeColor}`}>
                                {isUp ? "▲" : "▼"} {isUp ? "+" : ""}{t.changePct.toFixed(2)}%
                              </span>
                            )}
                            <span className="text-slate-700 text-[8px] mx-1">│</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* ═══ SECTOR HEATMAP ═══ */}
                {sectorSentiment.length > 0 && (
                  <div className="space-y-2">
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] font-mono uppercase font-bold text-violet-400 tracking-wider">
                        🌡️ Sector Sentiment Heatmap
                      </span>
                      <div className="flex-1 h-px bg-violet-500/20" />
                      <div className="flex items-center gap-1.5 text-[8px] font-mono text-slate-500">
                        <span className="w-2 h-2 rounded-sm bg-rose-500/60" /> Bearish
                        <span className="w-2 h-2 rounded-sm bg-slate-600/60 ml-1" /> Neutral
                        <span className="w-2 h-2 rounded-sm bg-emerald-500/60 ml-1" /> Bullish
                      </div>
                    </div>
                    <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-7 gap-2">
                      {sectorSentiment.slice(0, 14).map((s) => {
                        // Color based on avg_sentiment: -1 (red) → 0 (slate) → 1 (green)
                        const sent = s.avg_sentiment;
                        const bgColor = sent > 0.15 ? `rgba(16,185,129,${Math.min(0.35, sent * 0.4)})` :
                          sent < -0.15 ? `rgba(244,63,94,${Math.min(0.35, Math.abs(sent) * 0.4)})` :
                          "rgba(100,116,139,0.12)";
                        const borderColor = sent > 0.15 ? "border-emerald-500/25" :
                          sent < -0.15 ? "border-rose-500/25" : "border-white/8";
                        const textColor = sent > 0.15 ? "text-emerald-400" :
                          sent < -0.15 ? "text-rose-400" : "text-slate-400";
                        const sectorInfo = getSectorStyle(s.sector);

                        return (
                          <div
                            key={s.sector}
                            className={`heatmap-cell relative rounded-xl p-3 border ${borderColor} cursor-default group ${s.trendFlipped ? 'animate-pulse ring-2 ring-cyan-500/50' : ''}`}
                            style={{
                              background: bgColor,
                              "--cell-glow": sent > 0.15 ? "rgba(16,185,129,0.3)" :
                                sent < -0.15 ? "rgba(244,63,94,0.3)" : "rgba(100,116,139,0.15)",
                            } as React.CSSProperties}
                          >
                            <div className="flex items-center gap-1.5 mb-1 flex-wrap">
                              <span className="text-sm">{sectorInfo.emoji}</span>
                              <span className="text-[10px] font-semibold text-slate-200 capitalize truncate">
                                {s.sector.replace(/_/g, " ")}
                              </span>
                              {s.trendFlipped && <span title="Trend Flipped!" className="text-[10px]">⚡</span>}
                            </div>
                            <div className="flex items-end justify-between">
                              <div className={`text-lg font-bold font-mono ${textColor}`}>
                                {sent > 0 ? "+" : ""}{sent.toFixed(2)}
                              </div>
                              {s.trend && (
                                <div className={`text-[10px] font-mono mb-1 ${s.trend === "accelerating" ? "text-emerald-400" : s.trend === "decelerating" ? "text-rose-400" : "text-slate-600/50"}`} title={`Momentum: ${s.momentum?.toFixed(2)}`}>
                                  {s.trend === "accelerating" ? "↑↑" : s.trend === "decelerating" ? "↓↓" : "—"}
                                </div>
                              )}
                            </div>
                            <div className="text-[9px] text-slate-500 font-mono mt-0.5">
                              {s.event_count} events
                            </div>

                            {/* Tooltip on hover */}
                            <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 hidden group-hover:block z-20 w-48">
                              <div className="bg-slate-900 border border-white/10 rounded-lg p-2.5 shadow-xl text-[10px] space-y-1">
                                <div className="font-bold text-white capitalize">{s.sector.replace(/_/g, " ")}</div>
                                
                                {s.momentum !== undefined && (
                                  <div className="flex justify-between border-b border-white/10 pb-1 mb-1">
                                    <span className="text-slate-400">Momentum (24h vs 7d)</span>
                                    <span className={`font-mono ${s.momentum > 0 ? "text-emerald-400" : s.momentum < 0 ? "text-rose-400" : "text-slate-400"}`}>
                                      {s.momentum > 0 ? "+" : ""}{s.momentum.toFixed(2)}
                                    </span>
                                  </div>
                                )}
                                <div className="flex justify-between">
                                  <span className="text-emerald-400">▲ Bullish</span>
                                  <span className="text-white font-mono">{s.bullish} ({s.bullish_pct}%)</span>
                                </div>
                                <div className="flex justify-between">
                                  <span className="text-slate-400">— Neutral</span>
                                  <span className="text-white font-mono">{s.neutral}</span>
                                </div>
                                <div className="flex justify-between">
                                  <span className="text-rose-400">▼ Bearish</span>
                                  <span className="text-white font-mono">{s.bearish}</span>
                                </div>
                                <div className="h-1.5 w-full bg-slate-800 rounded-full overflow-hidden flex mt-1">
                                  <div className="bg-emerald-400" style={{ width: `${(s.bullish / s.event_count) * 100}%` }} />
                                  <div className="bg-slate-600" style={{ width: `${(s.neutral / s.event_count) * 100}%` }} />
                                  <div className="bg-rose-400" style={{ width: `${(s.bearish / s.event_count) * 100}%` }} />
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* ═══ TOP GAINERS SECTION (Equities only) ═══ */}
                {sectorFilter === "equities" && (() => {
                  const currentGainers = gainersTab === "all" ? allGainers : foGainers;

                  return (
                    <div className="space-y-3">
                      <div className="flex items-center gap-2">
                        <span className="text-[10px] font-mono uppercase font-bold text-emerald-400 tracking-wider">
                          🚀 Top Gainers (Recent)
                        </span>

                        {/* Tab Toggle */}
                        <div className="flex bg-slate-900/80 p-0.5 rounded-md border border-white/10 ml-2">
                          <button
                            onClick={() => setGainersTab("all")}
                            className={`px-2 py-0.5 text-[9px] font-mono rounded transition-colors ${gainersTab === "all"
                              ? "bg-emerald-500/20 text-emerald-400"
                              : "text-slate-500 hover:text-slate-300"
                              }`}
                          >
                            All Securities
                          </button>
                          <button
                            onClick={() => setGainersTab("fo")}
                            className={`px-2 py-0.5 text-[9px] font-mono rounded transition-colors ${gainersTab === "fo"
                              ? "bg-emerald-500/20 text-emerald-400"
                              : "text-slate-500 hover:text-slate-300"
                              }`}
                          >
                            F&O
                          </button>
                        </div>

                        <div className="flex-1 h-px bg-emerald-500/20" />
                        <span className="text-[10px] text-slate-600 font-mono">
                          {currentGainers.length} stocks
                        </span>
                      </div>

                      {gainersLoading && currentGainers.length === 0 ? (
                        <div className="glass-panel rounded-xl p-6 text-center">
                          <div className="w-5 h-5 border-2 border-emerald-400 border-t-transparent rounded-full animate-spin mx-auto mb-2" />
                          <p className="text-[11px] text-slate-500 font-mono">Scanning top gainers...</p>
                        </div>
                      ) : currentGainers.length === 0 ? (
                        <div className="glass-panel rounded-xl p-6 text-center border border-white/5">
                          <div className="text-2xl mb-2">📊</div>
                          <p className="text-xs text-slate-500">No gainer data available yet. Run equities ingestion during market hours.</p>
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
                          {currentGainers.map((gainer) => {
                            const isExpanded = expandedGainer === gainer.symbol;
                            const hasNews = gainer.related_news.length > 0;

                            return (
                              <div
                                key={gainer.symbol}
                                className={`glass-panel rounded-xl border transition-all duration-200 cursor-pointer ${isExpanded
                                  ? "border-emerald-500/40 bg-emerald-950/20 col-span-1 sm:col-span-2"
                                  : "border-white/8 hover:border-emerald-500/25"
                                  }`}
                                onClick={() => setExpandedGainer(isExpanded ? null : gainer.symbol)}
                              >
                                {/* Card Header */}
                                <div className="p-3.5 space-y-2">
                                  <div className="flex items-center justify-between">
                                    <div className="flex items-center gap-2">
                                      <span className="text-sm font-bold text-white">{gainer.name}</span>
                                      {gainer.event_type === "big_mover" && (
                                        <span className="px-1.5 py-0.5 text-[8px] font-mono font-bold uppercase rounded bg-orange-500/15 text-orange-400 border border-orange-500/25">
                                          🔥 BIG MOVE
                                        </span>
                                      )}
                                    </div>
                                    <div className="flex items-center gap-1">
                                      <span className="text-[10px] text-emerald-400 font-mono font-bold bg-emerald-500/10 px-1.5 py-0.5 rounded">
                                        ▲ +{gainer.change_pct.toFixed(2)}%
                                      </span>
                                    </div>
                                  </div>

                                  {/* Price Row */}
                                  <div className="flex items-baseline justify-between">
                                    <span className="text-lg font-bold text-white font-mono">
                                      ₹{gainer.last_price.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                    </span>
                                    <span className="text-[10px] text-slate-500 font-mono">
                                      Prev: ₹{gainer.prev_close.toFixed(2)}
                                    </span>
                                  </div>

                                  {/* Stats Row */}
                                  <div className="flex items-center gap-3 text-[10px] text-slate-400">
                                    {gainer.volume > 0 && (
                                      <span className="font-mono">
                                        Vol: {gainer.volume.toLocaleString()}
                                      </span>
                                    )}
                                    {gainer.high && gainer.low && (
                                      <span className="font-mono">
                                        H/L: ₹{gainer.high.toFixed(0)}/₹{gainer.low.toFixed(0)}
                                      </span>
                                    )}
                                  </div>

                                  {/* News indicator */}
                                  {hasNews && !isExpanded && (
                                    <div className="flex items-center gap-1.5 pt-1 border-t border-white/5">
                                      <span className="text-[9px] text-cyan-400 font-mono">
                                        📰 {gainer.related_news.length} related news
                                      </span>
                                      <span className="text-[9px] text-slate-600">— tap to expand</span>
                                    </div>
                                  )}
                                </div>

                                {/* Expanded: Related News */}
                                {isExpanded && (
                                  <div className="border-t border-emerald-500/20 p-3.5 space-y-2">
                                    <div className="flex items-center gap-1.5 mb-1">
                                      <span className="text-[9px] font-mono font-bold text-cyan-400 uppercase tracking-wider">
                                        📰 Why {gainer.name} is gaining
                                      </span>
                                    </div>

                                    {gainer.related_news.length === 0 ? (
                                      <p className="text-[11px] text-slate-500 italic">
                                        No specific news found for {gainer.name} today. The gain may be driven by broader market sentiment or sector rotation.
                                      </p>
                                    ) : (
                                      <div className="space-y-2">
                                        {gainer.related_news.map((news, idx) => {
                                          const feedLabel = news.feed_name || news.source.toUpperCase();
                                          const sentColor =
                                            news.sentiment_score !== null && news.sentiment_score > 0.2
                                              ? "text-emerald-400"
                                              : news.sentiment_score !== null && news.sentiment_score < -0.2
                                                ? "text-rose-400"
                                                : "text-slate-400";

                                          return (
                                            <div
                                              key={idx}
                                              className="p-2.5 rounded-lg bg-slate-900/60 border border-white/5 space-y-1"
                                              onClick={(e) => e.stopPropagation()}
                                            >
                                              <div className="flex items-center gap-2">
                                                <span className="px-1.5 py-0.5 text-[8px] font-mono font-bold uppercase rounded bg-slate-800 text-slate-300 border border-white/10">
                                                  {feedLabel}
                                                </span>
                                                <span className="text-[9px] text-slate-500 font-mono">
                                                  {timeAgo(news.published_at)}
                                                </span>
                                                {news.sentiment_score !== null && (
                                                  <span className={`text-[9px] font-mono font-bold ${sentColor}`}>
                                                    {news.sentiment_score > 0.2 ? "▲ Bullish" : news.sentiment_score < -0.2 ? "▼ Bearish" : "— Neutral"}
                                                  </span>
                                                )}
                                              </div>
                                              <p className="text-[11px] text-slate-200 leading-snug font-medium">
                                                {news.url ? (
                                                  <a
                                                    href={news.url}
                                                    target="_blank"
                                                    rel="noopener noreferrer"
                                                    className="hover:text-cyan-300 transition-colors"
                                                  >
                                                    {news.headline} ↗
                                                  </a>
                                                ) : (
                                                  news.headline
                                                )}
                                              </p>
                                              {news.body && (
                                                <p className="text-[10px] text-slate-400 leading-relaxed line-clamp-2">
                                                  {news.body.slice(0, 200)}{news.body.length > 200 ? "..." : ""}
                                                </p>
                                              )}
                                            </div>
                                          );
                                        })}
                                      </div>
                                    )}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* 2-Column Layout */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  {/* LEFT: News */}
                  <div className="space-y-2">
                    <div className="flex items-center gap-2 pb-1">
                      <span className="text-[10px] font-mono uppercase font-bold text-blue-400 tracking-wider">
                        📰 Market News
                      </span>
                      <div className="flex-1 h-px bg-blue-500/20" />
                      <span className="text-[10px] text-slate-600 font-mono">{newsEvents.length}</span>
                    </div>

                    {newsEvents.length === 0 ? (
                      <div className="glass-panel rounded-lg p-8 text-center">
                        <p className="text-xs text-slate-500">No news articles yet. Run the relevant ingestion.</p>
                      </div>
                    ) : (
                      <div className="space-y-2 max-h-[70vh] overflow-y-auto pr-1">
                        {newsEvents.map(renderNewsCard)}
                      </div>
                    )}
                  </div>

                  {/* RIGHT: Market Alerts */}
                  <div className="space-y-2">
                    <div className="flex items-center gap-2 pb-1">
                      <span className="text-[10px] font-mono uppercase font-bold text-amber-400 tracking-wider">
                        📊 Market Alerts
                      </span>
                      <div className="flex-1 h-px bg-amber-500/20" />
                      <span className="text-[10px] text-slate-600 font-mono">{marketEvents.length}</span>
                    </div>

                    {marketEvents.length === 0 ? (
                      <div className="glass-panel rounded-lg p-8 text-center">
                        <p className="text-xs text-slate-500">No market alerts detected yet.</p>
                      </div>
                    ) : (
                      <div className="space-y-2 max-h-[70vh] overflow-y-auto pr-1">
                        {marketEvents.map(renderMarketCard)}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* ════════════ NARRATIVES ════════════ */}
            {activeTab === "narratives" && (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-sm font-bold text-white">Evolving Narratives</h2>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Stories and macro threads connected across multiple events, detected automatically by AI.
                    </p>
                  </div>
                  <span className="text-[10px] text-slate-500 font-mono">
                    {narratives.filter(n => n.status === "active").length} active threads
                  </span>
                </div>

                {narratives.length === 0 ? (
                  <div className="glass-panel rounded-xl p-12 text-center space-y-3">
                    <div className="text-3xl">🧵</div>
                    <h3 className="text-sm font-semibold text-slate-200">No Narratives Detected Yet</h3>
                    <p className="text-xs text-slate-500 max-w-md mx-auto">
                      The AI is currently monitoring market events. Once multiple events connect into a broader story, they will appear here as ongoing narratives.
                    </p>
                    <div className="flex items-center justify-center gap-2 text-[10px] text-emerald-400/70 font-mono">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                      Auto-tracking active
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {narratives.map((n) => {
                      const sector = getSectorStyle(n.sector);
                      return (
                        <div key={n.id} className="glass-panel rounded-xl p-5 border border-white/8 space-y-3 relative overflow-hidden group">
                          {/* Top accent line */}
                          <div className={`absolute top-0 left-0 w-full h-1 bg-gradient-to-r ${n.status === 'active' ? 'from-purple-500 to-cyan-400' : 'from-slate-600 to-slate-500 opacity-50'}`} />
                          
                          <div className="flex items-start justify-between gap-2">
                            <h3 className="text-sm font-bold text-slate-100 pr-16">{n.title}</h3>
                            <span className={`absolute top-4 right-4 px-2 py-0.5 text-[9px] font-mono uppercase font-bold rounded border ${
                              n.status === 'active' ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20' : 
                              n.status === 'resolved' ? 'bg-indigo-500/10 text-indigo-400 border-indigo-500/20' :
                              'bg-slate-500/10 text-slate-400 border-slate-500/20'
                            }`}>
                              {n.status}
                            </span>
                          </div>

                          <div className="flex items-center gap-2 flex-wrap pb-1">
                            <span className={`text-[9px] font-mono uppercase ${sector.color}`}>
                              {sector.emoji} {sector.label}
                            </span>
                            <span className="text-slate-600 text-[8px]">│</span>
                            <span className="text-[10px] text-slate-400 font-mono">
                              Updated {timeAgo(n.updated_at)}
                            </span>
                            <span className="text-slate-600 text-[8px]">│</span>
                            <span className="text-[10px] text-slate-400 font-mono">
                              {n.event_ids.length} connected events
                            </span>
                          </div>

                          <p className="text-[12px] text-slate-300 leading-relaxed bg-slate-900/50 p-3 rounded-lg border border-white/5">
                            {n.summary}
                          </p>

                          {n.tickers && n.tickers.length > 0 && (
                            <div className="flex items-center gap-1.5 pt-2 flex-wrap">
                              <span className="text-[9px] text-slate-500 font-mono uppercase mr-1">Key Tickers:</span>
                              {n.tickers.map(t => (
                                <span key={t} className="px-1.5 py-0.5 text-[9px] font-mono font-bold bg-amber-500/10 text-amber-400 rounded border border-amber-500/20">
                                  ${t}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* ════════════ SIGNALS RADAR ════════════ */}
            {activeTab === "signals" && (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-sm font-bold text-white">High-Confidence Signals</h2>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Connections found by vector similarity + DeepSeek reasoning (≥70% confidence)
                    </p>
                  </div>
                  <span className="text-[10px] text-slate-500 font-mono">
                    {highConfidenceSignals.length} actionable
                  </span>
                </div>

                {highConfidenceSignals.length === 0 ? (
                  <div className="glass-panel rounded-xl p-12 text-center space-y-3">
                    <div className="text-3xl">📡</div>
                    <h3 className="text-sm font-semibold text-slate-200">No Signals Yet</h3>
                    <p className="text-xs text-slate-500 max-w-md mx-auto">
                      The AI engine is scanning all sectors 24/7 in the background. Cross-sector signals will appear here automatically when high-confidence connections are detected.
                    </p>
                    <div className="flex items-center justify-center gap-2 text-[10px] text-emerald-400/70 font-mono">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                      Auto-scanning active
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {highConfidenceSignals.map((sig) => {
                      const sectorA = getSectorStyle(sig.event_a?.category || "");
                      const sectorB = getSectorStyle(sig.event_b?.category || "");

                      return (
                        <div
                          key={sig.id}
                          className="glass-panel rounded-xl p-5 border border-white/8 space-y-4"
                          onClick={() => setSelectedSignal(selectedSignal?.id === sig.id ? null : sig)}
                        >
                          {/* Signal Header */}
                          <div className="flex items-start justify-between gap-4">
                            <div className="space-y-2 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                {confidenceBar(sig.confidence)}
                                {sig.instruments_affected?.map((inst) => (
                                  <span
                                    key={inst}
                                    className="px-2 py-0.5 text-[10px] font-mono font-bold rounded bg-amber-500/10 text-amber-400 border border-amber-500/20"
                                  >
                                    ${inst}
                                  </span>
                                ))}
                                  <span className="text-[10px] text-slate-600 font-mono">
                                    {timeAgo(sig.created_at)}
                                  </span>
                                  {sig.predicted_direction && (
                                    <span
                                      className={`px-2 py-0.5 text-[10px] font-mono font-bold rounded border ${
                                        sig.predicted_direction === 'bullish' ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20' :
                                        sig.predicted_direction === 'bearish' ? 'bg-rose-500/10 text-rose-400 border-rose-500/20' :
                                        'bg-slate-500/10 text-slate-400 border-slate-500/20'
                                      }`}
                                    >
                                      {sig.predicted_direction === 'bullish' ? '📈 Bullish' : sig.predicted_direction === 'bearish' ? '📉 Bearish' : '➖ Neutral'}
                                      {sig.predicted_timeframe && ` (${sig.predicted_timeframe})`}
                                    </span>
                                  )}
                                </div>

                              <p className="text-[13px] font-semibold text-slate-100 leading-snug">
                                {sig.mechanism}
                              </p>
                            </div>

                            {/* Outcome */}
                            <div className="flex flex-col items-end gap-1.5">
                              {sig.outcomes && sig.outcomes.length > 0 ? (
                                <span
                                  className={`px-2.5 py-1 rounded text-[10px] font-mono font-bold capitalize ${sig.outcomes[0].outcome === "win"
                                    ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30"
                                    : sig.outcomes[0].outcome === "loss"
                                      ? "bg-rose-500/20 text-rose-300 border border-rose-500/30"
                                      : "bg-slate-800 text-slate-300 border border-white/10"
                                    }`}
                                >
                                  {sig.outcomes[0].outcome}
                                </span>
                              ) : (
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setEditingOutcomeId(sig.id);
                                    setOutcomeForm({ acted_on: true, outcome: "win", notes: "", pnl_percent: "" });
                                  }}
                                  className="px-2 py-1 text-[10px] bg-slate-800 hover:bg-slate-700 text-cyan-300 border border-cyan-500/20 rounded transition cursor-pointer"
                                >
                                  + Log Outcome
                                </button>
                              )}
                            </div>
                          </div>

                          {/* Deep Writeup */}
                          {sig.deep_writeup && (
                            <div className="p-3 rounded-lg bg-cyan-950/30 border border-cyan-500/15 text-[11px] text-cyan-200/90 leading-relaxed">
                              <span className="font-bold text-cyan-400 text-[9px] font-mono uppercase block mb-1">
                                Deep Analysis:
                              </span>
                              {sig.deep_writeup}
                            </div>
                          )}

                          {/* Linked Events */}
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                            {[
                              { label: "Event A", data: sig.event_a, sector: sectorA },
                              { label: "Event B", data: sig.event_b, sector: sectorB },
                            ].map(({ label, data, sector }) => (
                              <div
                                key={label}
                                className="p-3 rounded-lg bg-slate-900/50 border border-white/5 text-xs space-y-1"
                              >
                                <div className="flex items-center justify-between">
                                  <span className={`text-[9px] font-mono font-bold uppercase ${sector.color}`}>
                                    {sector.emoji} {label}
                                  </span>
                                  <span className="text-[9px] text-slate-600">
                                    {data?.published_at?.slice(0, 10)}
                                  </span>
                                </div>
                                <p className="text-[11px] font-medium text-slate-200">
                                  {data?.enriched_events?.[0]?.summary || data?.headline || label}
                                </p>
                                {data?.enriched_events?.[0] &&
                                  sentimentBadge(data.enriched_events[0].sentiment_score)}
                              </div>
                            ))}
                          </div>

                          {/* Feedback Form */}
                          {editingOutcomeId === sig.id && (
                            <div
                              className="p-4 rounded-lg bg-slate-900 border border-cyan-500/30 space-y-3"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <div className="flex items-center justify-between">
                                <h4 className="text-[11px] font-bold text-white font-mono uppercase">
                                  Trade Outcome Log
                                </h4>
                                <button onClick={() => setEditingOutcomeId(null)} className="text-xs text-slate-400 hover:text-white cursor-pointer">✕</button>
                              </div>
                              <div className="grid grid-cols-3 gap-3">
                                <div>
                                  <label className="text-[9px] text-slate-500 uppercase block mb-1">Acted On?</label>
                                  <select
                                    value={outcomeForm.acted_on ? "yes" : "no"}
                                    onChange={(e) => setOutcomeForm({ ...outcomeForm, acted_on: e.target.value === "yes" })}
                                    className="w-full bg-slate-800 border border-white/10 rounded px-2 py-1 text-xs text-slate-200"
                                  >
                                    <option value="yes">Yes</option>
                                    <option value="no">No</option>
                                  </select>
                                </div>
                                <div>
                                  <label className="text-[9px] text-slate-500 uppercase block mb-1">Outcome</label>
                                  <select
                                    value={outcomeForm.outcome}
                                    onChange={(e) => setOutcomeForm({ ...outcomeForm, outcome: e.target.value })}
                                    className="w-full bg-slate-800 border border-white/10 rounded px-2 py-1 text-xs text-slate-200"
                                  >
                                    <option value="win">Win</option>
                                    <option value="loss">Loss</option>
                                    <option value="neutral">Neutral</option>
                                    <option value="no_action">No Action</option>
                                  </select>
                                </div>
                                <div>
                                  <label className="text-[9px] text-slate-500 uppercase block mb-1">PnL %</label>
                                  <input
                                    type="number"
                                    placeholder="+4.5"
                                    value={outcomeForm.pnl_percent}
                                    onChange={(e) => setOutcomeForm({ ...outcomeForm, pnl_percent: e.target.value })}
                                    className="w-full bg-slate-800 border border-white/10 rounded px-2 py-1 text-xs text-slate-200"
                                  />
                                </div>
                              </div>
                              <input
                                type="text"
                                placeholder="Notes..."
                                value={outcomeForm.notes}
                                onChange={(e) => setOutcomeForm({ ...outcomeForm, notes: e.target.value })}
                                className="w-full bg-slate-800 border border-white/10 rounded px-2 py-1 text-xs text-slate-200"
                              />
                              <div className="flex justify-end gap-2">
                                <button onClick={() => setEditingOutcomeId(null)} className="px-3 py-1 text-xs text-slate-400 hover:text-white cursor-pointer">
                                  Cancel
                                </button>
                                <button
                                  onClick={() => saveOutcome(sig.id)}
                                  className="px-4 py-1 text-xs font-semibold bg-emerald-500 text-slate-950 rounded hover:bg-emerald-400 transition cursor-pointer"
                                >
                                  Save
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* ════════════ ASK AI ════════════ */}
            {activeTab === "ask" && (
              <div className="flex flex-col h-[75vh]">
                {/* Chat Header */}
                <div className="flex items-center justify-between pb-3 border-b border-white/5">
                  <div>
                    <h2 className="text-sm font-bold text-white flex items-center gap-2">
                      <span className="text-lg">🧠</span> Nexovue AI Assistant
                    </h2>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Ask anything about markets — powered by your live data, signals, and macro indicators
                    </p>
                  </div>
                  {chatMessages.length > 0 && (
                    <button
                      onClick={() => setChatMessages([])}
                      className="px-2.5 py-1 text-[10px] text-slate-500 hover:text-rose-400 border border-white/5 hover:border-rose-500/30 rounded transition cursor-pointer"
                    >
                      Clear Chat
                    </button>
                  )}
                </div>

                {/* Chat Messages Area */}
                <div className="flex-1 overflow-y-auto py-4 space-y-4 scrollbar-hide">
                  {chatMessages.length === 0 ? (
                    <div className="flex flex-col items-center justify-center h-full space-y-6">
                      {/* Welcome State */}
                      <div className="text-center space-y-3">
                        <div className="text-5xl mb-2">🧠</div>
                        <h3 className="text-lg font-bold text-white">Your Personal Market Brain</h3>
                        <p className="text-xs text-slate-400 max-w-md">
                          I have access to all your live news, enriched events, AI signals, macro data, and market snapshots.
                          Ask me anything and I&apos;ll give you data-driven answers.
                        </p>
                      </div>

                      {/* Suggestion Cards */}
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2 w-full max-w-lg">
                        {chatSuggestions.map((suggestion, idx) => (
                          <button
                            key={idx}
                            onClick={() => sendChat(suggestion)}
                            className="text-left p-3 rounded-lg bg-slate-900/60 border border-white/5 hover:border-cyan-500/30 hover:bg-slate-800/60 transition group cursor-pointer"
                          >
                            <span className="text-[11px] text-slate-400 group-hover:text-cyan-300 transition-colors">
                              {suggestion}
                            </span>
                          </button>
                        ))}
                      </div>

                      {/* Data Sources */}
                      <div className="flex flex-wrap items-center justify-center gap-2 mt-2">
                        {["Live Events", "AI Signals", "Macro Data", "Sector Sentiment", "Price Snapshots"].map((source) => (
                          <span key={source} className="px-2 py-0.5 text-[9px] font-mono bg-emerald-500/10 text-emerald-400/70 border border-emerald-500/15 rounded-full">
                            ✓ {source}
                          </span>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <>
                      {chatMessages.map((msg, idx) => (
                        <div key={idx} className={`flex ${msg.role === "user" ? "justify-end" : "justify-start"}`}>
                          <div className={`max-w-[85%] ${msg.role === "user" ? "ml-8" : "mr-8"}`}>
                            {/* Message Header */}
                            <div className={`flex items-center gap-2 mb-1 ${msg.role === "user" ? "justify-end" : "justify-start"}`}>
                              {msg.role === "assistant" && (
                                <span className="w-5 h-5 rounded-full bg-gradient-to-br from-cyan-500 to-blue-600 flex items-center justify-center text-[9px] font-bold text-white">N</span>
                              )}
                              <span className="text-[9px] font-mono text-slate-600 uppercase">
                                {msg.role === "user" ? "You" : "Nexovue AI"}
                              </span>
                              {msg.role === "user" && (
                                <span className="w-5 h-5 rounded-full bg-slate-700 flex items-center justify-center text-[9px] font-bold text-slate-300">U</span>
                              )}
                            </div>

                            {/* Message Content */}
                            <div className={`rounded-xl p-4 text-xs leading-relaxed ${
                              msg.role === "user"
                                ? "bg-cyan-500/15 text-cyan-100 border border-cyan-500/20"
                                : "bg-slate-900/80 text-slate-200 border border-white/5"
                            }`}>
                              {msg.role === "assistant" ? (
                                <div
                                  className="prose prose-sm prose-invert prose-p:text-slate-300 prose-headings:text-white prose-li:text-slate-300 prose-a:text-cyan-400 prose-strong:text-white max-w-none space-y-2"
                                  dangerouslySetInnerHTML={{
                                    __html: msg.content
                                      .replace(/### (.*)/g, '<h4 class="mt-3 mb-1.5 font-bold text-cyan-300 text-[11px] uppercase tracking-wider">$1</h4>')
                                      .replace(/## (.*)/g, '<h3 class="mt-4 mb-1.5 font-bold text-white text-xs">$1</h3>')
                                      .replace(/\*\*(.*?)\*\*/g, '<strong class="text-white font-bold">$1</strong>')
                                      .replace(/`([^`]+)`/g, '<code class="px-1 py-0.5 bg-slate-800 text-cyan-300 rounded text-[10px]">$1</code>')
                                      .replace(/\[Event #(\d+)\]/g, '<span class="px-1.5 py-0.5 bg-purple-500/20 text-purple-300 rounded text-[9px] font-mono border border-purple-500/20">📎 Event #$1</span>')
                                      .replace(/\[Signal #(\d+)\]/g, '<span class="px-1.5 py-0.5 bg-amber-500/20 text-amber-300 rounded text-[9px] font-mono border border-amber-500/20">⚡ Signal #$1</span>')
                                      .replace(/- (.*)/g, '<li class="ml-3 list-disc marker:text-cyan-500/40 mb-0.5">$1</li>')
                                      .replace(/\n/g, '<br />')
                                  }}
                                />
                              ) : (
                                <span>{msg.content}</span>
                              )}
                            </div>

                            {/* Context Badges (for AI responses) */}
                            {msg.role === "assistant" && msg.context && (
                              <div className="flex items-center gap-2 mt-2 flex-wrap">
                                {msg.context.events_used > 0 && (
                                  <span className="px-1.5 py-0.5 text-[8px] font-mono bg-purple-500/10 text-purple-400 rounded border border-purple-500/15">
                                    📎 {msg.context.events_used} events referenced
                                  </span>
                                )}
                                {msg.context.signals_used > 0 && (
                                  <span className="px-1.5 py-0.5 text-[8px] font-mono bg-amber-500/10 text-amber-400 rounded border border-amber-500/15">
                                    ⚡ {msg.context.signals_used} signals
                                  </span>
                                )}
                                {msg.context.macro_indicators > 0 && (
                                  <span className="px-1.5 py-0.5 text-[8px] font-mono bg-emerald-500/10 text-emerald-400 rounded border border-emerald-500/15">
                                    📊 {msg.context.macro_indicators} macro indicators
                                  </span>
                                )}
                                {msg.elapsed_ms && (
                                  <span className="px-1.5 py-0.5 text-[8px] font-mono text-slate-600">
                                    {(msg.elapsed_ms / 1000).toFixed(1)}s
                                  </span>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      ))}

                      {/* Typing indicator */}
                      {chatLoading && (
                        <div className="flex justify-start">
                          <div className="mr-8">
                            <div className="flex items-center gap-2 mb-1">
                              <span className="w-5 h-5 rounded-full bg-gradient-to-br from-cyan-500 to-blue-600 flex items-center justify-center text-[9px] font-bold text-white">N</span>
                              <span className="text-[9px] font-mono text-slate-600 uppercase">Nexovue AI</span>
                            </div>
                            <div className="rounded-xl p-4 bg-slate-900/80 border border-white/5">
                              <div className="flex items-center gap-2">
                                <div className="flex gap-1">
                                  <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-bounce" style={{ animationDelay: "0ms" }}></span>
                                  <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-bounce" style={{ animationDelay: "150ms" }}></span>
                                  <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-bounce" style={{ animationDelay: "300ms" }}></span>
                                </div>
                                <span className="text-[10px] text-slate-500 font-mono">Searching your data & reasoning...</span>
                              </div>
                            </div>
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </div>

                {/* Chat Input */}
                <div className="pt-3 border-t border-white/5">
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      sendChat();
                    }}
                    className="flex items-end gap-2"
                  >
                    <div className="flex-1 relative">
                      <textarea
                        value={chatInput}
                        onChange={(e) => setChatInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && !e.shiftKey) {
                            e.preventDefault();
                            sendChat();
                          }
                        }}
                        placeholder="Ask about markets, prices, patterns, risks..."
                        rows={1}
                        className="w-full bg-slate-900/80 border border-white/10 focus:border-cyan-500/50 rounded-xl px-4 py-3 text-xs text-slate-200 placeholder:text-slate-600 focus:outline-none resize-none"
                        disabled={chatLoading}
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={!chatInput.trim() || chatLoading}
                      className="px-4 py-3 bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white text-xs font-bold rounded-xl transition disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer flex items-center gap-1.5"
                    >
                      {chatLoading ? (
                        <>
                          <span className="w-3 h-3 border-2 border-white/30 border-t-white rounded-full animate-spin"></span>
                          Thinking
                        </>
                      ) : (
                        <>Send</>
                      )}
                    </button>
                  </form>
                  <p className="text-[9px] text-slate-600 mt-1.5 font-mono text-center">
                    Powered by DeepSeek + your live Nexovue intelligence database · Press Enter to send
                  </p>
                </div>
              </div>
            )}

            {/* ════════════ WATCHLIST ════════════ */}
            {activeTab === "watchlist" && (
              <div className="space-y-4">
                {/* Watchlist Controls */}
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 bg-slate-900/60 p-3 rounded-xl border border-white/5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      onClick={() => setSelectedWatchlistTicker(null)}
                      className={`px-2.5 py-1 text-[11px] rounded-md font-mono font-medium transition cursor-pointer ${selectedWatchlistTicker === null
                        ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40"
                        : "bg-slate-800/80 text-slate-400 hover:text-slate-200 border border-white/5"
                        }`}
                    >
                      ALL
                    </button>
                    {watchlistTickers.map((t) => (
                      <div key={t.ticker} className="group relative flex items-center">
                        <button
                          onClick={() => setSelectedWatchlistTicker(t.ticker)}
                          className={`px-2.5 py-1 pr-6 text-[11px] rounded-md font-mono font-medium transition cursor-pointer ${selectedWatchlistTicker === t.ticker
                            ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40"
                            : "bg-slate-800/80 text-slate-400 hover:text-slate-200 border border-white/5"
                            }`}
                        >
                          ${t.ticker}
                        </button>
                        <button
                          onClick={() => handleRemoveWatchlist(t.ticker)}
                          className="absolute right-1 w-4 h-4 flex items-center justify-center text-[10px] text-slate-500 hover:text-rose-400 hover:bg-rose-500/20 rounded-full transition opacity-0 group-hover:opacity-100"
                          title="Remove from watchlist"
                        >
                          ×
                        </button>
                      </div>
                    ))}
                  </div>

                  <form onSubmit={handleAddWatchlist} className="flex items-center gap-2">
                    <input
                      type="text"
                      placeholder="Add ticker (e.g. TSLA)"
                      value={newWatchlistTicker}
                      onChange={(e) => setNewWatchlistTicker(e.target.value.toUpperCase())}
                      className="bg-slate-950 border border-white/10 rounded px-2.5 py-1 text-[11px] font-mono text-slate-200 w-32 focus:outline-none focus:border-emerald-500/50"
                    />
                    <button
                      type="submit"
                      disabled={!newWatchlistTicker.trim()}
                      className="px-2.5 py-1 bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 rounded text-[11px] font-semibold hover:bg-emerald-500/30 transition disabled:opacity-50 cursor-pointer disabled:cursor-not-allowed"
                    >
                      Add
                    </button>
                  </form>
                </div>

                {watchlistSignals.length === 0 ? (
                  <div className="glass-panel rounded-xl p-12 text-center">
                    <p className="text-xs text-slate-500">No active signals for selected watchlist</p>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {watchlistSignals.map((sig) => (
                      <div key={sig.id} className="glass-panel rounded-lg p-4 border border-white/5 space-y-2">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            {confidenceBar(sig.confidence)}
                            {sig.instruments_affected?.map((i) => (
                              <span key={i} className="px-1.5 py-0.5 text-[10px] font-mono bg-amber-500/10 text-amber-400 rounded">
                                ${i}
                              </span>
                            ))}
                          </div>
                          <span className="text-[10px] text-slate-600 font-mono">{timeAgo(sig.created_at)}</span>
                        </div>
                        <p className="text-[12px] text-slate-200 leading-relaxed">{sig.mechanism}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* ════════════ HISTORY ════════════ */}
            {activeTab === "history" && (
              <div className="space-y-4">
                <h2 className="text-sm font-bold text-white">
                  Connection Archive ({signals.length} total)
                </h2>
                <div className="space-y-2">
                  {signals.map((sig) => (
                    <div
                      key={sig.id}
                      className="glass-panel rounded-lg p-3.5 border border-white/5 flex flex-col md:flex-row md:items-center justify-between gap-3"
                    >
                      <div className="space-y-1 flex-1">
                        <div className="flex items-center gap-2">
                          {confidenceBar(sig.confidence)}
                          {sig.instruments_affected?.map((inst) => (
                            <span key={inst} className="text-[10px] text-amber-400 font-mono">${inst}</span>
                          ))}
                        </div>
                        <p className="text-[11px] text-slate-300">{sig.mechanism}</p>
                      </div>
                      <span className="text-[10px] text-slate-600 font-mono">{timeAgo(sig.created_at)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}
