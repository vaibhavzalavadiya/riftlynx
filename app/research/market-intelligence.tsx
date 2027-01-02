"use client";

import { useRef, useState } from "react";
import { Sparkles } from "lucide-react";
import { instruments, type Brief, type SymbolKey } from "@/lib/market-intelligence";

const utc = (time: string | number) => new Date(time).toISOString().slice(0,19).replace("T"," ") + " UTC";

export function MarketIntelligence({symbol}: {symbol:SymbolKey}) {
  const [report, show] = useState<Brief>();
  const [busy, working] = useState(false);
  const [error, warn] = useState("");
  const lock = useRef(false);
  async function analyse() {
    if (lock.current) return;
    lock.current = true;
    working(true);
    warn("");
    show(undefined);
    try {
      const res = await fetch("/api/market-intelligence", {
        method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({symbol}),
      });
      if (res.status === 401) return warn("owner");
      const data = await res.json();
      if (!res.ok) return warn(data.error || "Analysis unavailable.");
      if (data?.symbol !== symbol) return warn("The report did not match the selected market. No automatic retry.");
      show(data);
    } catch {
      warn("Connection interrupted. No automatic retry.");
    } finally {
      lock.current = false;
      working(false);
    }
  }
  return <section className="panel detail market-brief" aria-label="AI Market Intelligence">
    <div className="between wrap">
      <div>
        <h2><Sparkles className="purple" /> AI Market Intelligence</h2>
        <small>{instruments[symbol].name} · {symbol} perpetual · Delta</small>
      </div>
      <div className="inline wrap">
        <small>On demand · One paid request</small>
        <button className="primary" disabled={busy} onClick={analyse}>{busy ? "Analysing…" : "Analyse Now"}</button>
      </div>
    </div>
    <div aria-live="polite">
      {busy && <p>Checking closed candles, live order flow and news from the last 24 hours…</p>}
      {error === "owner" ? <a className="text-link" href="/owner" target="_blank" rel="noopener">Sign in as owner, then return to analyse</a>
        : error && <p role="alert">{error}</p>}
      {report && <>
        <div className="between wrap"><h3>{report.direction}</h3><small>Mark ${report.flow.position.mark.toLocaleString("en-US")} · {utc(report.asOf)}</small></div>
        <div className="brief-trends">
          {report.trends.map(t=>t && <div key={t.interval}>
            <strong>{t.interval}</strong> <b className={t.changePct > 0 ? "up" : t.changePct < 0 ? "down" : "neutral"}>{t.changePct > 0 && "+"}{t.changePct}%</b>
            <small>Volume {t.volumeVsPrior4}×</small>
          </div>)}
        </div>
        <small>Change over four closed bars · Latest volume vs previous four · Snapshot only</small>
        {report.outlook && <section className="brief-outlook">
          <div className="between wrap">
            <h3>Next possible direction · <span className={report.outlook.side === "Upside lean" ? "up" : report.outlook.side === "Downside lean" ? "down" : "muted"}>{report.outlook.side}</span></h3>
            <small>{report.outlook.window} · Until {utc(report.outlook.until)}</small>
          </div>
          <p>{report.outlook.reason} A 15m close above <b className="up">USD {report.outlook.upper}</b> supports upside.
            A close below <b className="down">USD {report.outlook.lower}</b> supports downside. Inside the range, neither breakout is confirmed.</p>
          <small>Rule-based scenario · Last five closed 15m bars · No probability estimate</small>
        </section>}
        {report.aiError && <p role="alert">Market snapshot only · {report.aiError} No automatic retry.</p>}
        {report.explanation && report.explanation.split(/\n+/).map((p,i)=><p key={i}>{p}</p>)}
        <details open={!!report.aiError}>
          <summary>Market evidence · {report.news.length} headlines</summary>
          <p>Buy-initiated {report.flow.trades ? report.flow.trades.buyPct+"%" : "unavailable"} · Depth imbalance {report.flow.depth ? report.flow.depth.imbalancePct+"%" : "unavailable"} · Open interest {report.flow.position.contracts.toLocaleString()} contracts · Funding {report.flow.funding ? report.flow.funding.percent+"%" : "unavailable"}</p>
          {report.news.map((n,i)=><p key={i}>[{i+1}] {n.url ? <a className="up" target="_blank" rel="noopener noreferrer" href={n.url}>{n.headline}</a> : n.headline}<br/><small>{n.source} · {utc(n.published_at)}</small></p>)}
        </details>
        {!report.news.length && <p>{report.newsAvailable ? "No matching headlines in the last 24 hours." : "News unavailable."} Market data only.</p>}
        {!report.aiError && <small>DeepSeek V4 Flash · {report.tokens ?? "—"} tokens · {report.cost == null ? "Cost unavailable" : "$"+report.cost.toFixed(10)} · Research only</small>}
      </>}
    </div>
  </section>;
}
