export interface EnrichedData {
  id: string;
  tickers: string[];
  sector: string;
  sentiment_score: number;
  impact_score?: number;
  category: string;
  summary: string;
  enriched_at: string;
}

export interface RawEvent {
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

export interface OutcomeData {
  id: string;
  acted_on: boolean;
  outcome: "win" | "loss" | "neutral" | "no_action" | "pending";
  notes: string | null;
  pnl_percent: number | null;
  updated_at: string;
}

export interface SignalItem {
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

export interface GainerNewsItem {
  headline: string;
  body: string | null;
  url: string | null;
  source: string;
  feed_name: string | null;
  published_at: string;
  sentiment_score: number | null;
}

export interface GainerStock {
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

export interface Narrative {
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

export interface MarketTicker {
  ticker: string;
  name: string;
  value: number;
  changePct: number;
  unit: string;
  category: string;
}

export interface AnalyticsData {
  elapsed_ms: number;
  stats: {
    total_events: number;
    total_enriched: number;
    total_connections: number;
    high_confidence_signals: number;
  };
  fear_greed: {
    score: number;
    label: string;
    sentiment_component: number;
    bullish_ratio: number;
  };
  sector_sentiment: {
    sector: string;
    avg_sentiment: number;
    event_count: number;
    bullish: number;
    bearish: number;
    neutral: number;
    bullish_pct: number;
    avg24h: number;
    avg3d: number;
    avg7d: number;
    momentum: number;
    trend: string;
    trendFlipped: boolean;
  }[];
  win_rate_by_bracket: {
    bracket: string;
    wins: number;
    losses: number;
    neutral: number;
    no_action: number;
    total_pnl: number;
    count: number;
    win_rate: number;
    avg_pnl: number;
  }[];
  top_tickers: { ticker: string; count: number }[];
  event_volume: {
    date: string;
    total: number;
    by_category: Record<string, number>;
  }[];
  sentiment_timeline: {
    date: string;
    crypto: number | null;
    equities: number | null;
    energy: number | null;
  }[];
  sector_correlations: { pair: string; count: number }[];
}
