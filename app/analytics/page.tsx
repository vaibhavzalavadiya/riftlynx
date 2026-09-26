"use client";

import { useEffect, useState, useCallback } from "react";
import Link from "next/link";

interface AnalyticsData {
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

export default function AnalyticsDashboard() {
  const [data, setData] = useState<AnalyticsData | null>(null);
  const [loading, setLoading] = useState(true);

  const fetchAnalytics = useCallback(async () => {
    try {
      setLoading(true);
      const res = await fetch("/api/analytics");
      const json = await res.json();
      if (json.ok) {
        setData(json);
      }
    } catch (err) {
      console.error("Failed to load analytics", err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchAnalytics();
  }, [fetchAnalytics]);

  if (loading || !data) {
    return (
      <div className="min-h-screen bg-[#060913] flex items-center justify-center">
        <div className="flex flex-col items-center gap-4">
          <div className="flex gap-1.5">
            <div className="w-2 h-2 bg-violet-500 rounded-full animate-bounce" style={{ animationDelay: "0ms" }} />
            <div className="w-2 h-2 bg-cyan-400 rounded-full animate-bounce" style={{ animationDelay: "150ms" }} />
            <div className="w-2 h-2 bg-emerald-400 rounded-full animate-bounce" style={{ animationDelay: "300ms" }} />
          </div>
          <p className="text-sm font-mono text-slate-500 tracking-wider">COMPILING ANALYTICS...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#060913] text-slate-200 font-sans selection:bg-cyan-500/30">
      {/* HEADER */}
      <header className="sticky top-0 z-50 bg-[#060913]/90 backdrop-blur-md border-b border-white/5 py-4 px-6">
        <div className="max-w-[1400px] mx-auto flex items-center justify-between">
          <div className="flex items-center gap-4">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-violet-600 to-cyan-400 flex items-center justify-center shadow-lg shadow-violet-500/20 font-mono font-bold text-slate-950">
              NA
            </div>
            <div>
              <h1 className="text-lg font-bold tracking-tight text-white">Platform Analytics</h1>
              <p className="text-xs text-slate-500">System intelligence metrics & performance</p>
            </div>
          </div>
          <Link
            href="/"
            className="px-4 py-2 bg-slate-800/80 hover:bg-slate-700 text-slate-300 text-sm font-medium rounded-lg border border-white/5 transition"
          >
            ← Back to Dashboard
          </Link>
        </div>
      </header>

      <main className="max-w-[1400px] mx-auto px-4 md:px-6 py-8 space-y-6">
        {/* STATS OVERVIEW */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <StatCard title="Total Events Ingested" value={data.stats.total_events.toLocaleString()} color="cyan" />
          <StatCard title="Events Enriched (AI)" value={data.stats.total_enriched.toLocaleString()} color="violet" />
          <StatCard title="Vector Connections" value={data.stats.total_connections.toLocaleString()} color="emerald" />
          <StatCard title="High-Conf Signals" value={data.stats.high_confidence_signals.toLocaleString()} color="amber" />
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* WIN RATE BY CONFIDENCE */}
          <div className="glass-panel p-6 rounded-2xl border border-white/5">
            <h3 className="text-sm font-bold text-white mb-4 flex items-center gap-2">
              <span className="text-emerald-400">🎯</span> Signal Performance by Confidence
            </h3>
            <div className="space-y-4">
              {data.win_rate_by_bracket.map((b) => (
                <div key={b.bracket} className="space-y-1.5">
                  <div className="flex justify-between text-xs">
                    <span className="font-mono text-slate-400">Score {b.bracket}%</span>
                    <span className="font-bold text-white">{b.win_rate}% Win Rate</span>
                  </div>
                  <div className="h-2 w-full bg-slate-900 rounded-full overflow-hidden flex">
                    <div className="bg-emerald-500" style={{ width: `${(b.wins / Math.max(1, b.count)) * 100}%` }} title="Wins" />
                    <div className="bg-rose-500" style={{ width: `${(b.losses / Math.max(1, b.count)) * 100}%` }} title="Losses" />
                    <div className="bg-slate-700" style={{ width: `${(b.neutral / Math.max(1, b.count)) * 100}%` }} title="Neutral" />
                  </div>
                  <div className="flex justify-between text-[10px] text-slate-500">
                    <span>{b.count} signals tracked</span>
                    <span className={b.avg_pnl > 0 ? "text-emerald-400" : b.avg_pnl < 0 ? "text-rose-400" : ""}>
                      Avg PnL: {b.avg_pnl > 0 ? "+" : ""}{b.avg_pnl}%
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* SECTOR SENTIMENT */}
          <div className="glass-panel p-6 rounded-2xl border border-white/5">
            <h3 className="text-sm font-bold text-white mb-4 flex items-center gap-2">
              <span className="text-cyan-400">🌡️</span> 30-Day Sector Sentiment
            </h3>
            <div className="space-y-3">
              {data.sector_sentiment.slice(0, 7).map((s) => (
                <div key={s.sector} className="flex items-center gap-3 p-2 rounded-lg bg-slate-900/40 border border-white/5">
                  <div className="w-24 text-xs font-medium text-slate-300 capitalize truncate">
                    {s.sector.replace("_", " ")}
                  </div>
                  <div className="flex-1 flex items-center gap-2">
                    <div className="h-1.5 flex-1 bg-slate-800 rounded-full overflow-hidden flex">
                      <div className="bg-emerald-400" style={{ width: `${(s.bullish / s.event_count) * 100}%` }} />
                      <div className="bg-slate-600" style={{ width: `${(s.neutral / s.event_count) * 100}%` }} />
                      <div className="bg-rose-400" style={{ width: `${(s.bearish / s.event_count) * 100}%` }} />
                    </div>
                  </div>
                  <div className="w-16 text-right text-xs font-mono font-bold">
                    <span className={s.avg_sentiment > 0.1 ? "text-emerald-400" : s.avg_sentiment < -0.1 ? "text-rose-400" : "text-slate-400"}>
                      {s.avg_sentiment > 0 ? "+" : ""}{s.avg_sentiment.toFixed(2)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* CROSS-SECTOR CORRELATIONS */}
          <div className="glass-panel p-6 rounded-2xl border border-white/5">
            <h3 className="text-sm font-bold text-white mb-4 flex items-center gap-2">
              <span className="text-violet-400">🔗</span> Top Cross-Sector Correlations
            </h3>
            <div className="flex flex-wrap gap-2">
              {data.sector_correlations.map((c) => (
                <div key={c.pair} className="px-3 py-2 rounded-lg bg-slate-900/60 border border-white/5 flex items-center gap-2">
                  <span className="text-xs text-slate-300 font-mono capitalize">{c.pair.replace(/_/g, " ")}</span>
                  <span className="px-1.5 py-0.5 rounded bg-violet-500/20 text-violet-300 text-[10px] font-bold">
                    {c.count}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* TOP TICKERS */}
          <div className="glass-panel p-6 rounded-2xl border border-white/5">
            <h3 className="text-sm font-bold text-white mb-4 flex items-center gap-2">
              <span className="text-amber-400">🔥</span> Most Discussed Tickers (30d)
            </h3>
            <div className="flex flex-wrap gap-2">
              {data.top_tickers.map((t) => (
                <div key={t.ticker} className="px-2.5 py-1 rounded border border-white/10 bg-slate-950 flex items-center gap-1.5">
                  <span className="text-xs font-bold text-slate-200">${t.ticker}</span>
                  <span className="text-[10px] text-slate-500 font-mono">{t.count}</span>
                </div>
              ))}
            </div>
          </div>
          {/* EVENT VOLUME CHART */}
          <div className="glass-panel p-6 rounded-2xl border border-white/5 lg:col-span-2">
            <h3 className="text-sm font-bold text-white mb-4 flex items-center gap-2">
              <span className="text-indigo-400">📈</span> 14-Day Event Ingestion Volume
            </h3>
            <div className="h-[200px] w-full flex items-end justify-between gap-1 mt-4 relative">
              {data.event_volume.length === 0 ? (
                <div className="absolute inset-0 flex items-center justify-center text-xs text-slate-500">
                  No volume data available.
                </div>
              ) : (
                data.event_volume.map((day, i) => {
                  const maxVol = Math.max(...data.event_volume.map(d => d.total), 1);
                  const heightPct = (day.total / maxVol) * 100;
                  const d = new Date(day.date);
                  const dateLabel = d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
                  
                  return (
                    <div key={day.date} className="relative group w-full flex flex-col items-center justify-end h-full">
                      <div className="absolute -top-12 opacity-0 group-hover:opacity-100 transition-opacity bg-slate-900 border border-white/10 p-2 rounded text-[10px] z-10 w-24 text-center pointer-events-none shadow-xl">
                        <div className="text-slate-300 font-bold">{dateLabel}</div>
                        <div className="text-indigo-400 font-mono mt-0.5">{day.total} events</div>
                      </div>
                      <div 
                        className="w-full bg-gradient-to-t from-indigo-900/50 to-indigo-500/80 rounded-t-sm hover:brightness-125 transition-all"
                        style={{ height: `${heightPct}%`, minHeight: '4px' }}
                      />
                      <div className="text-[9px] font-mono text-slate-500 mt-2 truncate w-full text-center">
                        {dateLabel}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* AI SENTIMENT TIMELINE CHART */}
          <div className="glass-panel p-6 rounded-2xl border border-white/5 lg:col-span-2">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <span className="text-fuchsia-400">🧠</span> Sector Sentiment Evolution (14 Days)
              </h3>
              <div className="flex items-center gap-3 text-[10px] font-mono">
                <div className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-amber-400"></span>Crypto</div>
                <div className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-emerald-400"></span>Equities</div>
                <div className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-rose-400"></span>Energy</div>
              </div>
            </div>
            
            <div className="h-[250px] w-full relative mt-4 pb-8">
              {/* Y-axis grid lines */}
              <div className="absolute inset-0 bottom-8 flex flex-col justify-between">
                {[1, 0.5, 0, -0.5, -1].map((val) => (
                  <div key={val} className="w-full h-px bg-white/5 relative flex items-center">
                    <span className="absolute -left-6 text-[9px] font-mono text-slate-500 w-5 text-right">{val > 0 ? '+'+val : val}</span>
                  </div>
                ))}
              </div>
              
              <svg className="absolute inset-0 bottom-8 h-[calc(100%-2rem)] w-full overflow-visible" preserveAspectRatio="none">
                {/* 0 line */}
                <line x1="0" y1="50%" x2="100%" y2="50%" stroke="rgba(255,255,255,0.2)" strokeWidth="1" strokeDasharray="4 4" />
                
                {data.sentiment_timeline && data.sentiment_timeline.length > 0 && (
                  <>
                    {/* Draw Paths */}
                    {['crypto', 'equities', 'energy'].map((sector, sIdx) => {
                      const colors = { crypto: '#fbbf24', equities: '#34d399', energy: '#fb7185' };
                      const color = colors[sector as keyof typeof colors];
                      
                      // Filter out nulls but keep track of indices for X position
                      const points = data.sentiment_timeline.map((day, i) => {
                        const val = day[sector as keyof typeof day] as number | null;
                        if (val === null) return null;
                        // Map val [-1, 1] to y [100%, 0%]
                        const y = ((1 - val) / 2) * 100;
                        const x = (i / Math.max(1, data.sentiment_timeline.length - 1)) * 100;
                        return { x, y, val };
                      }).filter(Boolean) as {x: number, y: number, val: number}[];

                      if (points.length < 2) return null;

                      const pathD = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x}% ${p.y}%`).join(' ');

                      return (
                        <g key={sector}>
                          <path d={pathD} fill="none" stroke={color} strokeWidth="2" className="drop-shadow-[0_0_4px_rgba(255,255,255,0.3)]" />
                          {points.map((p, i) => (
                            <circle key={i} cx={`${p.x}%`} cy={`${p.y}%`} r="3" fill="#0f172a" stroke={color} strokeWidth="1.5" />
                          ))}
                        </g>
                      );
                    })}
                  </>
                )}
              </svg>

              {/* X-Axis labels for line chart */}
              <div className="absolute bottom-0 left-0 right-0 flex justify-between px-2">
                {data.sentiment_timeline && data.sentiment_timeline.map((day, i) => {
                  const d = new Date(day.date);
                  // Show every 2nd day or first/last to avoid crowding
                  const showLabel = i === 0 || i === data.sentiment_timeline.length - 1 || i % 2 === 0;
                  return (
                    <div key={day.date} className="text-[9px] font-mono text-slate-500 truncate text-center" style={{ width: `${100/data.sentiment_timeline.length}%` }}>
                      {showLabel ? d.toLocaleDateString("en-US", { month: "short", day: "numeric" }) : ''}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}

function StatCard({ title, value, color }: { title: string; value: string | number; color: "cyan" | "emerald" | "amber" | "violet" }) {
  const colors = {
    cyan: "from-cyan-500/20 to-cyan-500/5 text-cyan-400 border-cyan-500/20",
    emerald: "from-emerald-500/20 to-emerald-500/5 text-emerald-400 border-emerald-500/20",
    amber: "from-amber-500/20 to-amber-500/5 text-amber-400 border-amber-500/20",
    violet: "from-violet-500/20 to-violet-500/5 text-violet-400 border-violet-500/20",
  };

  return (
    <div className={`p-5 rounded-2xl border bg-gradient-to-b ${colors[color]} backdrop-blur-sm flex flex-col gap-1`}>
      <span className="text-xs font-medium text-slate-400 uppercase tracking-wider">{title}</span>
      <span className="text-3xl font-bold font-mono tracking-tight text-white">{value}</span>
    </div>
  );
}
