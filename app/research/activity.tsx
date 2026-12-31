"use client";

import { Activity, ArrowUpRight, AudioLines, Layers3, Scale, Sparkles } from "lucide-react";
import { useState } from "react";
import { analyzeFlow, fresh } from "@/lib/flow-analysis";
import type { FlowSnapshot, FlowView } from "@/lib/market-flow";
import { amt, compact, price, tone, type Navigate } from "../workspace/common";
import { signed } from "./chart";
import { useFlow } from "./flow-panel";

const time = (ms: number) => new Date(ms).toISOString().slice(11, 19);
const share = (v: number) => (100 * v).toFixed(1) + "%";

function Book({ view: v, connected }: { view: FlowView; connected: boolean }) {
  const [count, select] = useState(7);
  const book = v.depth;
  const ok = fresh(book, v.now, 20);
  const half = (rows: { price: number; size: number }[]) => {
    let total = 0;
    return rows.slice(0, count).map((r) => ({ ...r, total: (total += r.size) }));
  };
  const asks = half(book?.asks ?? []),
    bids = half(book?.bids ?? []);
  const max = Math.max(1, asks.at(-1)?.total ?? 0, bids.at(-1)?.total ?? 0);
  const side = (rows: typeof asks, ask: boolean) => (
    <div className={"half " + (ask ? "asks" : "bids")}>
      {rows.map((r) => (
        <div key={r.price} className="level">
          <i style={{ width: (r.total / max) * 100 + "%" }} />
          <span>{price(r.price).slice(1)}</span>
          <span>{amt(r.size)}</span>
          <span>{amt(r.total)}</span>
        </div>
      ))}
    </div>
  );
  return (
    <section className="panel book">
      <div className="panel-head">
        <h2>
          <Layers3 />
          Order book
        </h2>
        <span className="status">
          <i className={"dot" + (ok ? "" : " warn")} />
          {!book ? "Waiting" : !ok ? "Stale" : connected ? "Connected" : "Snapshot"}
        </span>
        <select aria-label="Levels per side" value={count} onChange={(e) => select(+e.target.value)}>
          {[5, 7, 10].map((n) => (
            <option key={n} value={n}>
              {n} levels
            </option>
          ))}
        </select>
      </div>
      <div className="level labels">
        <span>Price (USD)</span>
        <span>Size</span>
        <span>Total</span>
      </div>
      {book && ok ? (
        <>
          {side(asks.reverse(), true)}
          <div className="mid">
            <b>{price((book.asks[0].price + book.bids[0].price) / 2)}</b>
            <small>Mid</small>
            <span>
              Spread <strong>{book.spreadBp.toFixed(2)} bp</strong>
            </span>
          </div>
          {side(bids, false)}
        </>
      ) : (
        <div className="empty">{book ? "Waiting for fresh quotes" : "Waiting for two-sided depth"}</div>
      )}
      <footer className="chart-foot">
        <span>Delta · {v.symbol} · Contracts</span>
        <span>{book ? time(book.at) + " UTC" : "—"}</span>
      </footer>
    </section>
  );
}

function Takers({ v }: { v: FlowView }) {
  const t = fresh(v.tape, v.now, 30) ? v.tape : null;
  const pct = t ? t.buys / (t.buys + t.sells) : 0;
  return (
    <section className="panel detail">
      <div className="panel-head">
        <h2>
          <AudioLines />
          Order flow
        </h2>
        <small>{v.live ? "Last 60s" : "Recent trades"}</small>
      </div>
      {t ? (
        <>
          <div className="between">
            <b className="up">Buy {share(pct)}</b>
            <b className="down">{share(1 - pct)} Sell</b>
          </div>
          <div className="meter">
            <i style={{ width: pct * 100 + "%" }} />
          </div>
          <div className="between">
            <small>{amt(t.buys)} contracts</small>
            <small>{amt(t.sells)} contracts</small>
          </div>
        </>
      ) : (
        <p className="muted">Waiting for recent trades</p>
      )}
      <dl>
        <dt>Net taker volume</dt>
        <dd className={tone(t?.delta)}>{amt(t?.delta)}</dd>
        <dt>Largest trade</dt>
        <dd>{amt(t?.largest)}</dd>
        <dt title="Cumulative volume delta since connection">Session CVD</dt>
        <dd className={tone(v.cvd)}>{v.prints ? amt(v.cvd) : "—"}</dd>
      </dl>
      {t && (
        <small>
          {t.count} trades · {time(t.first)} – {time(t.at)} UTC
        </small>
      )}
    </section>
  );
}

function Position({ v }: { v: FlowView }) {
  const p = fresh(v.position, v.now, 30) ? v.position : null;
  const f = fresh(v.funding, v.now, 120) ? v.funding : null;
  return (
    <section className="panel detail">
      <div className="panel-head">
        <h2>
          <Activity />
          Open interest &amp; funding
        </h2>
      </div>
      <div className="two stats">
        <div>
          <small>OI · Contracts</small>
          <b>{amt(p?.contracts)}</b>
        </div>
        <div>
          <small>Funding {f?.hours ? "· " + f.hours + "h" : ""}</small>
          <b className={tone(f?.percent)}>{f ? amt(f.percent) + "%" : "—"}</b>
        </div>
      </div>
      <dl>
        <dt>Open interest · USD</dt>
        <dd>{v.valuation && fresh(v.valuation, v.now, 90) ? "$" + compact(v.valuation.usd) : "—"}</dd>
        <dt>OI change · 6h USD</dt>
        <dd className={tone(p?.usd6h)}>{price(p?.usd6h)}</dd>
        <dt>Mark price</dt>
        <dd>{price(p?.mark)}</dd>
        <dt>Index price</dt>
        <dd>{price(p?.index)}</dd>
      </dl>
    </section>
  );
}

function Liquidity({ v }: { v: FlowView }) {
  const d = fresh(v.depth, v.now, 20) ? v.depth : null;
  const change = d && v.liquidity;
  return (
    <section className="panel detail">
      <div className="panel-head">
        <h2>
          <Scale />
          Liquidity
        </h2>
        <small>{d && d.depth + " levels per side"}</small>
      </div>
      <div className="between">
        <b className="up">{amt(d?.bidSize)} bids</b>
        <b className="down">{amt(d?.askSize)} asks</b>
      </div>
      {d && (
        <div className="meter">
          <i style={{ width: share((d.imbalance + 1) / 2) }} />
        </div>
      )}
      <dl>
        <dt>Depth imbalance</dt>
        <dd>{d ? signed(d.imbalance * 100, "%") : "—"}</dd>
        <dt>Bid size change</dt>
        <dd>{signed(change?.bidPct, "%")}</dd>
        <dt>Ask size change</dt>
        <dd>{signed(change?.askPct, "%")}</dd>
        <dt>Spread change</dt>
        <dd>{signed(change?.spreadBp)}</dd>
      </dl>
      <small>
        {change ? "Over " + change.seconds + "s · Sizes in contracts" : "Waiting for comparable quotes"}
      </small>
    </section>
  );
}

function Interpretation({ v, open, go }: { v: FlowView; open: boolean; go: Navigate }) {
  const { reading, positioning, reference, carry, premium, limited } = analyzeFlow(v);
  return (
    <section className="panel detail interpretation">
      <div className="panel-head">
        <h2>
          <Sparkles />
          Second-level analysis
        </h2>
        {!open && (
          <button
            className="icon"
            title="Full analysis"
            aria-label="Full analysis"
            onClick={() => go("flow")}
          >
            <ArrowUpRight />
          </button>
        )}
      </div>
      <h3 className={limited ? "muted" : "purple"}>{reading.title}</h3>
      <p>{reading.evidence}</p>
      <p>
        <strong>Alternative</strong> {reading.alternative}
      </p>
      {open && (
        <>
          <p>
            <strong>Next check</strong> {reading.check}
          </p>
          <hr />
          <h3>Positioning &amp; carry</h3>
          <p>{positioning}</p>
          <p>{reference}</p>
          <p>
            {carry} Mark vs. index {signed(premium)}.
          </p>
          <small>
            Rule-based hypotheses · {v.rejected} rejected messages · Participant identities unknown
          </small>
        </>
      )}
    </section>
  );
}

export function ActivityPanels({
  symbol,
  initial,
  stream,
  open,
  go,
  chart,
}: {
  symbol: string;
  initial: FlowSnapshot | null;
  stream: boolean;
  open: boolean;
  go: Navigate;
  chart: React.ReactNode;
}) {
  const { view: v, connected } = useFlow({ symbol, initial, stream });
  const book = <Book view={v} connected={connected} />;
  return open ? (
    <>
      <div className="main-grid">
        <Interpretation v={v} open go={go} />
        {book}
      </div>
      <div className="three">
        <Takers v={v} />
        <Liquidity v={v} />
        <Position v={v} />
      </div>
      <p className="muted">
        Delta · {symbol} · {connected ? "Public stream with snapshot fallback" : "Public snapshots"} · Session
        CVD resets on reconnect. Trade sizes are shown in contracts.
      </p>
    </>
  ) : (
    <>
      <div className="main-grid">
        {chart}
        {book}
      </div>
      <div className="three">
        <Takers v={v} />
        <Position v={v} />
        <Interpretation v={v} open={false} go={go} />
      </div>
    </>
  );
}
