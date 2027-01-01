"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChartNoAxesCombined, ChevronLeft, ChevronRight, RadioTower } from "lucide-react";
import { browserUniverse, browserPreview } from "../research/public-data";
import type { Research } from "@/lib/research";
import type { rankCrypto } from "@/lib/delta";
import type { Scan } from "@/lib/volume-scanner";
import { signed, stamp } from "../research/chart";
import { amt, compact, Pending, pretty, price, tone, useResource } from "./common";
import type { AnalyticsData, MarketTicker } from "./types";

type Data = { snapshot: Research };
function Table({
  title,
  caption,
  fields,
  rows,
}: {
  title: string;
  caption?: string;
  fields: string[];
  rows: ReactNode[][];
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ before: false, after: false });
  useEffect(() => {
    const el = viewport.current!;
    function check() {
      const before = el.scrollLeft > 1;
      const after = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
      setEdges((old) => (old.before === before && old.after === after ? old : { before, after }));
    }
    const observer = new ResizeObserver(check);
    observer.observe(el);
    observer.observe(el.querySelector("table")!);
    el.addEventListener("scroll", check);
    return () => {
      el.removeEventListener("scroll", check);
      observer.disconnect();
    };
  }, []);
  function move(direction: number) {
    const el = viewport.current!;
    const pinned = el.querySelector("th")!.clientWidth;
    el.scrollBy({ left: direction * Math.max(80, el.clientWidth - pinned - 40) });
  }
  return (
    <section className="panel table-panel">
      <div className="panel-head">
        <h2>{title}</h2>
        {(edges.before || edges.after) && (
          <div className="column-tools">
            <button
              className="icon"
              disabled={!edges.before}
              aria-label={"Previous columns in " + title}
              onClick={() => move(-1)}
            >
              <ChevronLeft />
            </button>
            <button
              className="icon"
              disabled={!edges.after}
              aria-label={"More columns in " + title}
              onClick={() => move(1)}
            >
              <ChevronRight />
            </button>
          </div>
        )}
      </div>
      {caption && <p className="muted">{caption}</p>}
      <div className="scroll" ref={viewport}>
        <table aria-label={title}>
          <thead>
            <tr>
              {fields.map((f) => (
                <th key={f}>{f}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={i}>
                {row.map((v, k) => (
                  <td key={k}>{v}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!rows.length && <div className="empty">No observations</div>}
    </section>
  );
}

function Macro() {
  const { data, ...loading } = useResource<{ tickers: MarketTicker[] }>("/api/market-overview");
  return data ? (
    <Table
      title="Economic indicators"
      fields={["Indicator", "Series", "Latest stored value", "Change"]}
      rows={data.tickers.map((t) => [
        t.name,
        t.ticker,
        amt(t.value) + " " + t.unit,
        signed(t.changePct, "%"),
      ])}
    />
  ) : (
    <Pending {...loading} />
  );
}

function Universe() {
  const { data, ...loading } = useResource<{ markets: ReturnType<typeof rankCrypto>; asOf: number }>(
    "/api/research/universe", 60000, browserUniverse,
  );
  const [tier, filter] = useState("all");
  const [query, search] = useState("");
  const [page, select] = useState(0);
  if (!data) return <Pending {...loading} />;
  const match = data.markets.filter(
    (m) => (tier === "all" || m.tier === tier) && m.symbol.includes(query.trim().toUpperCase()),
  );
  const limit = 12;
  const pages = Math.max(1, Math.ceil(match.length / limit));
  const current = Math.min(page, pages - 1);
  return (
    <section className="universe">
      <div className="between wrap">
        <div className="filters">
          {["all", "core", "promoted", "light"].map((key) => (
            <button
              key={key}
              aria-pressed={tier === key}
              onClick={() => {
                filter(key);
                select(0);
              }}
            >
              {key === "promoted" ? "Promotion candidates" : key} ·{" "}
              {data.markets.filter((m) => key === "all" || m.tier === key).length}
            </button>
          ))}
        </div>
        <input
          type="search"
          value={query}
          onChange={(e) => {
            search(e.target.value);
            select(0);
          }}
          placeholder="Find a contract"
          aria-label="Find a contract"
        />
      </div>
      {loading.failed && <p className="down">Refresh failed. Showing the last available ranking.</p>}
      <Table
        title="Delta crypto perpetuals"
        caption={
          "Observed " +
          stamp(data.asOf) +
          " UTC. This turnover ranking previews five non-core candidates. The collector can retain recent promotions in the top ten."
        }
        fields={["Contract", "Coverage preview", "Mark (USD)", "24h change", "24h turnover", "Volume"]}
        rows={match.slice(current * limit, (current + 1) * limit).map((m) => [
          m.symbol,
          m.tier === "promoted" ? "Candidate" : m.tier,
          m.mark_price == null ? "—" : m.mark_price.toLocaleString("en-US", { maximumSignificantDigits: 9 }),
          <span key="change" className={tone(m.change_24h)}>
            {signed(m.change_24h, "%")}
          </span>,
          m.turnover_usd == null ? "—" : "$" + compact(m.turnover_usd),
          m.volume == null ? "—" : compact(m.volume),
        ])}
      />
      <div className="between">
        <small>
          {match.length} contracts · Page {current + 1} of {pages}
        </small>
        <div className="inline">
          <button className="action" disabled={!current} onClick={() => select(current - 1)}>
            Previous
          </button>
          <button className="action" disabled={current + 1 === pages} onClick={() => select(current + 1)}>
            Next
          </button>
        </div>
      </div>
    </section>
  );
}

function Matrix({ snapshot: s }: Data) {
  return (
    <Table
      title="Cross-market correlations"
      caption="95 matched log returns. Gaps and flat series are excluded."
      fields={["Delta", ...s.markets.map((m) => m.asset)]}
      rows={s.correlations.map((row, i) => [
        s.markets[i].asset,
        ...row.map((n, j) => (
          <span
            key={j}
            className={"heat " + (i === j ? "neutral" : tone(n))}
            style={{
              backgroundColor:
                n == null || i === j
                  ? "transparent"
                  : (n > 0 ? "rgba(31,208,165," : "rgba(255,97,124,") + Math.abs(n) * 0.23 + ")",
            }}
          >
            {n?.toFixed(2) ?? "—"}
          </span>
        )),
      ])}
    />
  );
}

export function Comparisons({ snapshot: s }: Data) {
  return (
    <>
      <Table
        title="Cross-exchange pricing"
        caption="Delta perpetual vs. Kraken spot at the latest close. Changes cover four intervals. Basis is the premium in basis points."
        fields={[
          "Contract",
          "Perpetual",
          "Spot",
          "Basis",
          "Basis z-score",
          "Perp move",
          "Spot move",
          "Basis change",
        ]}
        rows={s.markets.map((m) => {
          const p = m.points.at(-1)!;
          return [
            m.symbol,
            price(p.perp?.close),
            price(p.cash),
            signed(p.basis),
            signed(m.z, ""),
            signed(m.move?.perp, "%"),
            signed(m.move?.spot, "%"),
            signed(m.move?.change),
          ];
        })}
      />
      <p className="muted">
        Gold, silver and oil track token contracts. Spot comparison applies to crypto pairs with a configured
        Kraken feed.
      </p>
      <Matrix snapshot={s} />
      <Universe />
      <Macro />
    </>
  );
}

export function Health({ snapshot: s }: Data) {
  return (
    <Table
      title="Candle availability"
      caption="Latency measures server fetch time. Inactive intervals had no trades. All times are UTC."
      fields={["Contract", "Source", "Status", "Last close", "Missing", "Inactive", "Latency"]}
      rows={s.markets.flatMap((m) =>
        [m.delta, m.kraken].flatMap((h, i) =>
          h
            ? [
                [
                  m.symbol,
                  i ? "Kraken spot" : "Delta perp",
                  <span key="state" className={h.current ? "up" : "down"}>
                    {h.error ? "Unavailable" : h.current ? "Current" : "Gap"}
                  </span>,
                  h.last ? stamp(h.last) : "—",
                  h.missing,
                  h.inactive,
                  h.latency + " ms",
                ],
              ]
            : [],
        ),
      )}
    />
  );
}

export function Risk({ snapshot: s }: Data) {
  return (
    <>
      <Table
        title="Price risk"
        caption={
          "Sample volatility per " +
          s.resolution +
          " interval and peak-to-trough drawdown from closed prices. A missing close excludes the series."
        }
        fields={["Perpetual", "24h move", "Volatility", "Max drawdown", "Low close", "High close"]}
        rows={s.markets.map((m) => {
          const closes = m.points.flatMap((p) => (p.perp ? [p.perp.close] : []));
          const first = [m.symbol, signed(m.daily, "%")];
          if (closes.length !== m.points.length) return [...first, "—", "—", "—", "—"];
          let peak = closes[0],
            dd = 0;
          const returns = closes.slice(1).map((n, i) => {
            peak = Math.max(peak, n);
            dd = Math.min(dd, n / peak - 1);
            return Math.log(n / closes[i]);
          });
          const mean = returns.reduce((a, b) => a + b, 0) / returns.length;
          const vol = Math.sqrt(returns.reduce((a, b) => a + (b - mean) ** 2, 0) / (returns.length - 1));
          return [
            ...first,
            (100 * vol).toFixed(3) + "%",
            signed(100 * dd, "%"),
            price(Math.min(...closes)),
            price(peak),
          ];
        })}
      />
      <Matrix snapshot={s} />
    </>
  );
}

export function Lab() {
  const { data, ...loading } = useResource<{ rows: Scan[]; source: string; errors: string[] }>(
    "/api/research/scanner",
    300000, browserPreview,
  );
  const [query, filter] = useState("");
  const ratio = (s: Scan) => (s.mean_volume ? s.volume / s.mean_volume : 0);
  const rows = data?.rows
    .filter((r) => r.symbol.includes(query.toUpperCase()) || r.status.includes(query.toLowerCase()))
    .sort((a, b) => ratio(b) - ratio(a));
  return (
    <>
      <section className="panel detail">
        <div className="panel-head">
          <h2>
            <RadioTower />
            6× volume expansion
          </h2>
          <span className="tag">Crypto only</span>
        </div>
        <p>
          Compare the last closed 4h candle with the previous 20. At 6× average volume, watch the next four
          15m closes for a break above the high or below the low.
        </p>
        <p className="muted">
          Research observations only. Confirmation describes a price break. Profitability has not been tested.
        </p>
      </section>
      {data && rows ? (
        <>
          <div className="between wrap">
            <p>
              {data.source === "worker" ? "Stored scan" : "On-demand preview · 10 core contracts"} ·{" "}
              {data.rows.length} results
            </p>
            <input
              aria-label="Filter scanner"
              placeholder="Symbol or status"
              value={query}
              onChange={(e) => filter(e.target.value)}
            />
          </div>
          {(data.errors.length > 0 || loading.failed) && (
            <p className="down">Incomplete refresh · {data.errors.join(", ")}</p>
          )}
          <Table
            title="4h detection & 15m confirmation"
            caption={
              data.rows.length
                ? "Candle opened " + stamp(data.rows[0].spike_open) + " UTC"
                : "No scan returned"
            }
            fields={[
              "Contract",
              "Multiple",
              "Status",
              "Volume",
              "20-bar mean",
              "Range",
              "Break close",
              "Checked through (UTC)",
            ]}
            rows={rows.map((r) => [
              r.symbol,
              r.mean_volume ? ratio(r).toFixed(2) + "×" : "—",
              r.status + " " + (r.direction ?? ""),
              compact(r.volume),
              compact(r.mean_volume),
              price(r.spike_low) + " – " + price(r.spike_high),
              price(r.confirmation_price),
              stamp(Date.parse(r.checked_at) / 1000),
            ])}
          />
        </>
      ) : (
        <Pending {...loading} />
      )}
    </>
  );
}

export function Analytics() {
  const { data: d, ...loading } = useResource<AnalyticsData>("/api/analytics");
  if (!d) return <Pending {...loading} />;
  const max = Math.max(1, ...d.event_volume.map((e) => e.total));
  return (
    <>
      <div className="four">
        {Object.entries(d.stats).map(([label, n]) => (
          <div className="panel detail stat" key={label}>
            <small>{pretty(label)}</small>
            <b>{amt(n)}</b>
          </div>
        ))}
      </div>
      <div className="main-grid">
        <section className="panel detail">
          <div className="panel-head">
            <h2>
              <ChartNoAxesCombined />
              Daily events
            </h2>
          </div>
          <div className="bars">
            {d.event_volume.map((e) => (
              <div
                key={e.date}
                title={Object.entries(e.by_category ?? {})
                  .map(([k, n]) => k + " " + n)
                  .join(" · ")}
              >
                <small>{e.total}</small>
                <i style={{ height: (110 * e.total) / max + 1 }} />
                <small>{e.date.slice(-5)}</small>
              </div>
            ))}
          </div>
        </section>
        <section className="panel detail stat">
          <small>Fear &amp; greed · News sentiment</small>
          <b>{d.fear_greed.score} / 100</b>
          <h3>{d.fear_greed.label}</h3>
          <div className="meter">
            <i style={{ width: d.fear_greed.score + "%" }} />
          </div>
          <p>{d.fear_greed.bullish_ratio}% bullish</p>
        </section>
      </div>
      <Table
        title="Sector sentiment"
        fields={["Sector", "Events", "Bullish", "Bearish", "Neutral", "24h", "3d", "7d", "Momentum", "Trend"]}
        rows={d.sector_sentiment.map((s) => [
          pretty(s.sector),
          s.event_count,
          s.bullish,
          s.bearish,
          s.neutral,
          s.avg24h,
          s.avg3d,
          s.avg7d,
          s.momentum,
          s.trend,
        ])}
      />
      <Table
        title="Outcomes by confidence"
        fields={[
          "Confidence",
          "Records",
          "Wins",
          "Losses",
          "Neutral",
          "No action",
          "Win rate",
          "Avg. P&L",
          "Total P&L",
        ]}
        rows={d.win_rate_by_bracket.map((b) => [
          b.bracket,
          b.count,
          b.wins,
          b.losses,
          b.neutral,
          b.no_action,
          b.wins + b.losses ? b.win_rate + "%" : "—",
          signed(b.avg_pnl, "%"),
          signed(b.total_pnl, "%"),
        ])}
      />
      <div className="two">
        <Table
          title="Ticker mentions"
          fields={["Ticker", "Count"]}
          rows={d.top_tickers.map((t) => [t.ticker, t.count])}
        />
        <Table
          title="Sector connections"
          fields={["Pair", "Count"]}
          rows={d.sector_correlations.map((t) => [pretty(t.pair), t.count])}
        />
      </div>
      <Table
        title="Sentiment timeline"
        fields={["Date", "Crypto", "Equities", "Energy"]}
        rows={d.sentiment_timeline.map((t) => [t.date, amt(t.crypto), amt(t.equities), amt(t.energy)])}
      />
    </>
  );
}
