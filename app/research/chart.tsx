"use client";

import { memo, useEffect, useRef, useState } from "react";
import {
  ChartCandlestick,
  ChartNoAxesCombined,
  ChevronLeft,
  ChevronRight,
  LoaderCircle,
  Maximize2,
  Minimize2,
} from "lucide-react";
import type { Market, Research } from "@/lib/research";
import { amt, AssetIcon, compact, names, price, tone } from "../workspace/common";

export const signed = (n?: number | null, unit = " bp") =>
  n == null ? "—" : (n >= 0.005 ? "+" : "") + (Math.abs(n) < 0.005 ? 0 : n).toFixed(2) + unit;
export const stamp = (t: number) => new Date(t * 1000).toISOString().slice(5, 16).replace("T", " ");
const green = "#25d4ac",
  red = "#ff657d";

function line(values: (number | null)[], x: (i: number) => number, y: (n: number) => number) {
  return values
    .map((v, i) => (v === null ? "" : (values[i - 1] == null ? "M" : "L") + x(i) + " " + y(v)))
    .join("");
}

function Sparkline({ market, step }: { market: Market; step: number }) {
  const closes = market.points.slice(-86400 / step).map((p) => p.perp?.close ?? null);
  const prices = closes.filter((n) => n !== null);
  const min = Math.min(...prices),
    range = Math.max(...prices) - min;
  if (prices.length < 2) return <span className="no-spark">No recent trades</span>;
  const d = line(
    closes,
    (i) => (i * 200) / (closes.length - 1),
    (n) => (range ? 31 - (27 * (n - min)) / range : 17),
  );
  const id = "area-" + market.asset;
  return (
    <svg viewBox="0 0 200 42" preserveAspectRatio="none" className="spark" aria-hidden>
      <defs>
        <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
          <stop stopColor="currentColor" stopOpacity=".24" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>
      {prices.length === closes.length && <path fill={"url(#" + id + ")"} d={d + "L200 42 H0Z"} />}
      <path
        d={d}
        stroke="currentColor"
        strokeWidth="1.7"
        vectorEffect="non-scaling-stroke"
        fill="none"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function Quotes({
  snapshot,
  selected,
  choose,
}: {
  snapshot: Research;
  selected: string;
  choose: (asset: string) => void;
}) {
  const strip = useRef<HTMLElement>(null);
  useEffect(() => {
    const row = strip.current!;
    function reveal() {
      const card = row.querySelector<HTMLElement>('[aria-pressed="true"]');
      if (!card || row.scrollWidth <= row.clientWidth) return;
      const offset = card.getBoundingClientRect().left - row.getBoundingClientRect().left;
      if (offset < 0 || offset + card.offsetWidth > row.clientWidth)
        row.scrollLeft += offset - (row.clientWidth - card.offsetWidth) / 2;
    }
    const observer = new ResizeObserver(reveal);
    observer.observe(row);
    return () => observer.disconnect();
  }, [selected]);
  return (
    <section ref={strip} className="quotes" aria-label="Perpetual markets">
      {snapshot.markets.map((m) => (
        <button
          key={m.asset}
          className={"quote " + tone(m.daily)}
          aria-pressed={m.asset === selected}
          title={m.name + " · Delta perpetual · Last closed price and 24h change"}
          onClick={() => choose(m.asset)}
        >
          <div>
            <AssetIcon asset={m.asset} />
            <strong>{names[m.asset]}</strong>
            <small>{m.asset}</small>
          </div>
          <div className="quote-data">
            <b>{price(m.points.at(-1)?.perp?.close)}</b>
            <span>{signed(m.daily, "%")}</span>
          </div>
          <Sparkline market={m} step={snapshot.step} />
        </button>
      ))}
    </section>
  );
}

type ChartProps = {
  market: Market;
  resolution: Research["resolution"];
  change: (v: string) => void;
  pending: boolean;
};
export const Chart = memo(function Chart({ market: m, resolution, change, pending }: ChartProps) {
  const [hover, point] = useState<number | null>(null);
  const [selection, pin] = useState<{ time: number; resolution: string } | null>(null);
  const [spot, compare] = useState(false);
  const [curve, toggle] = useState(false);
  const [large, zoom] = useState(false);
  const [{ width, height }, measure] = useState({ width: 900, height: 340 });
  const area = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) =>
      measure({
        width: Math.max(235, entry.contentRect.width),
        height: Math.max(155, entry.contentRect.height),
      }),
    );
    observer.observe(area.current!);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape") zoom(false);
    }
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, []);
  const points = m.points;
  const bars = points.flatMap((v) => v.perp ?? []);
  const end = points.length - 1;
  // Keep an inspected candle anchored to its timestamp as the live window rolls.
  const selected =
    selection?.resolution === resolution ? points.findIndex((p) => p.time === selection.time) : -1;
  const cursor = selected >= 0 ? selected : hover;
  const idx = cursor ?? end;
  const bar = points[idx].perp;
  const last = points[end].perp?.close;
  const values = [
    ...bars.flatMap((b) => [b.high, b.low]),
    ...points.flatMap((v) => (spot && v.cash ? [v.cash] : [])),
  ];
  const high = Math.max(...values),
    low = Math.min(...values),
    range = high - low || 1;
  const maxVol = Math.max(1, ...bars.map((b) => b.volume));
  const plot = width - 78,
    unit = plot / points.length,
    body = Math.max(1, unit * 0.7);
  const x = (i: number) => (i + 0.5) * unit;
  const atPointer = (e: React.PointerEvent<SVGSVGElement>) => {
    const bounds = e.currentTarget.getBoundingClientRect();
    const index = Math.floor((((e.clientX - bounds.left) / bounds.width) * width) / unit);
    return Math.max(0, Math.min(end, index));
  };
  function inspect(index: number) {
    point(null);
    pin({ time: points[index].time, resolution });
  }
  const floor = height - 30;
  const hist = Math.min(100, height * 0.16);
  const divisions = height < 215 ? 3 : 5;
  const cursorLeft = Math.min(plot - 94, Math.max(0, x(idx) - 47));
  const y = (v: number) => 18 + ((floor - hist - 35) * (high - v)) / range;
  const ticks = width < 500 ? [0, 32, 64] : resolution === "1h" ? [0, 24, 48, 72] : [0, 16, 32, 48, 64, 80];
  const color = bar && bar.close < bar.open ? red : green;
  const latestColor = last && last < points[end].perp!.open ? red : green;
  return (
    <section className={"panel chart" + (large ? " expanded" : "")}>
      <div className="chart-top">
        <div className="instrument">
          <AssetIcon asset={m.asset} />
          <h2>
            {m.asset}
            <span>/USD</span>
          </h2>
          <small>Perpetual</small>
        </div>
        <div className="inline controls">
          <div className="switch">
            {["15m", "1h", "4h"].map((r) => (
              <button
                key={r}
                aria-pressed={r === resolution}
                onClick={() => {
                  pin(null);
                  change(r);
                }}
              >
                {r}
              </button>
            ))}
          </div>
          <div className="switch">
            <button title="Candles" aria-label="Candles" aria-pressed={!curve} onClick={() => toggle(false)}>
              <ChartCandlestick />
            </button>
            <button
              title="Line chart"
              aria-label="Line chart"
              aria-pressed={curve}
              onClick={() => toggle(true)}
            >
              <ChartNoAxesCombined />
            </button>
          </div>
          <button
            className="icon"
            aria-label={large ? "Restore chart" : "Expand chart"}
            onClick={() => zoom(!large)}
          >
            {large ? <Minimize2 /> : <Maximize2 />}
          </button>
        </div>
      </div>
      <div className="ohlc">
        {bar ? (
          <>
            {(["open", "high", "low", "close"] as const).map((k) => (
              <span key={k}>
                {k[0].toUpperCase()} <b style={{ color }}>{amt(bar[k])}</b>
              </span>
            ))}
            <span>
              Vol <b>{compact(bar.volume)}</b>
            </span>
            {spot && <span className="purple">Spot {price(points[idx].cash)}</span>}
          </>
        ) : (
          "No trade for this interval"
        )}
      </div>
      <div className="plot" ref={area}>
        {bars.length ? (
          <svg
            viewBox={"0 0 " + width + " " + height}
            preserveAspectRatio="none"
            role="img"
            tabIndex={0}
            aria-label={
              m.name + " price and contract volume. Tap a candle or use the arrow keys to inspect it."
            }
            onKeyDown={(e) => {
              if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
                e.preventDefault();
                inspect(Math.max(0, Math.min(end, idx + (e.key === "ArrowRight" ? 1 : -1))));
              } else if (e.key === "Escape") {
                point(null);
                pin(null);
              }
            }}
            onBlur={() => point(null)}
            onPointerMove={(e) => {
              if (selected < 0) point(atPointer(e));
            }}
            onPointerUp={(e) => {
              if (e.isPrimary && e.button === 0) inspect(atPointer(e));
            }}
            onPointerCancel={() => point(null)}
            onPointerLeave={() => point(null)}
          >
            {Array.from({ length: divisions + 1 }, (_, i) => high - (i * range) / divisions).map((v, i) => (
              <g key={i}>
                <path d={"M0 " + y(v) + "h" + plot} className="gridline" />
                {(!last || Math.abs(y(last) - y(v)) > 16) && (
                  <text x={plot + 9} y={y(v) + 4}>
                    {amt(+v.toFixed(high < 100 ? 3 : 2))}
                  </text>
                )}
              </g>
            ))}
            {ticks.map((i) => (
              <g key={i}>
                <path d={"M" + x(i) + " 0V" + floor} className="gridline" />
                {(cursor == null || x(i) + (i ? 22 : 39) < cursorLeft || x(i) > cursorLeft + 116) && (
                  <text x={x(i)} y={floor + 22} textAnchor={i ? "middle" : "start"}>
                    {resolution === "15m"
                      ? stamp(points[i].time).slice(6)
                      : stamp(points[i].time).slice(0, 5)}
                  </text>
                )}
              </g>
            ))}
            <path d={"M0 " + floor + "h" + plot} className="gridline" />
            {points.map(({ perp: b }, i) => {
              if (!b) return null;
              const c = b.close >= b.open ? green : red,
                h = (hist * b.volume) / maxVol;
              return (
                <g key={i} fill={c}>
                  {!curve && (
                    <>
                      <line x1={x(i)} x2={x(i)} y1={y(b.high)} y2={y(b.low)} stroke={c} />
                      <rect
                        x={x(i) - body / 2}
                        y={y(Math.max(b.open, b.close))}
                        width={body}
                        height={Math.max(1, Math.abs(y(b.open) - y(b.close)))}
                      />
                    </>
                  )}
                  <rect x={x(i) - body / 2} y={floor - h} width={body} height={h} opacity=".5" />
                </g>
              );
            })}
            {curve && (
              <path
                d={line(
                  points.map((p) => p.perp?.close ?? null),
                  x,
                  y,
                )}
                stroke={green}
                strokeWidth={2}
                fill="none"
              />
            )}
            {spot && (
              <path
                d={line(
                  points.map((p) => p.cash),
                  x,
                  y,
                )}
                stroke="#b598ff"
                strokeWidth={1.7}
                fill="none"
              />
            )}
            {last != null && (
              <g transform={"translate(0 " + y(last) + ")"}>
                <line x2={plot} stroke={latestColor} strokeDasharray="4 4" opacity=".8" />
                <rect x={plot} width="77" height="21" y="-10.5" rx="4" fill={latestColor} />
                <text style={{ fill: "#051519", fontWeight: 700 }} x={plot + 38} y={4} textAnchor="middle">
                  {amt(last)}
                </text>
              </g>
            )}
            {cursor != null && (
              <g>
                <path d={"M" + x(idx) + " 0V" + floor} stroke="#97acbc" strokeDasharray="4 3" />
                {bar && <circle cx={x(idx)} cy={y(bar.close)} r="4" fill={color} stroke="#fff" />}
                <g transform={"translate(" + cursorLeft + " " + (floor + 5) + ")"}>
                  <rect width="94" height="24" fill="#25394e" rx="4" />
                  <text x="47" y="16" textAnchor="middle" style={{ fill: "white" }}>
                    {stamp(points[idx].time)}
                  </text>
                </g>
              </g>
            )}
          </svg>
        ) : (
          <div className="empty">Closed candles unavailable for {m.symbol}</div>
        )}
        {pending && (
          <span className="updating inline" role="status">
            <LoaderCircle size={15} className="animate-spin" />
            Updating candles…
          </span>
        )}
      </div>
      {selected >= 0 && (
        <div className="inspection">
          <button
            className="icon"
            aria-label="Previous candle"
            disabled={idx === 0}
            onClick={() => inspect(idx - 1)}
          >
            <ChevronLeft />
          </button>
          <span aria-live="polite">{stamp(points[idx].time)} UTC</span>
          <button
            className="icon"
            aria-label="Next candle"
            disabled={idx === end}
            onClick={() => inspect(idx + 1)}
          >
            <ChevronRight />
          </button>
          <button className="text-link" onClick={() => pin(null)}>
            Latest
          </button>
        </div>
      )}
      <footer className="chart-foot">
        <span>
          Delta · {m.name} · {resolution}
        </span>
        {m.kraken && (
          <label className="inline purple">
            <input type="checkbox" checked={spot} onChange={(e) => compare(e.target.checked)} /> Kraken spot
            {!m.kraken.current && " (gap)"}
          </label>
        )}
        <span>{stamp(points[idx].time)} UTC</span>
      </footer>
    </section>
  );
});
