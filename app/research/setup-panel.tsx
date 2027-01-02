"use client";

import { useResource } from "../workspace/common";
import { outcome, type Prediction } from "@/lib/paper";
import type { SymbolKey } from "@/lib/market-intelligence";

type Report = {at:number; reason:string; prediction:Prediction|null; rows?:Prediction[]|null; locked?:boolean};
const stamp = (ms:number) => new Date(ms).toISOString().slice(5,16).replace("T"," ")+" UTC";

export function SetupPanel({symbol}:{symbol:SymbolKey}) {
  const {data,failed,reload} = useResource<Report>("/api/research/setups?symbol="+symbol,60000);
  const p = data?.prediction;
  const results = data?.rows?.map(row=>outcome(row,data.at)) ?? [];
  const wins = results.filter(r=>r==="Correct").length;
  const scored = wins+results.filter(r=>r==="Miss").length;
  return <section className="panel detail">
    <div className="between wrap">
      <h2>Smart trade setup · {symbol}</h2>
      <small>Paper only · {failed ? "Offline" : data ? stamp(data.at) : "Checking market…"}</small>
    </div>
    {failed ? <button onClick={reload}>Retry setup</button> : data && <>
      <p><strong>{p ? p.side+"side watch" : "Wait"}</strong> {data.reason}</p>
      {p && <>
        <div className="brief-trends">
          <div>Mark <b>${p.reference.toFixed(2)}</b></div>
          <div>Confirm {p.side==="Up"?"above":"below"} <b>${p.trigger}</b></div>
          <div>Invalid {p.side==="Up"?"below":"above"} <b>${p.invalidation}</b></div>
        </div>
        <small>Use 15m closes through {stamp(p.until)} · Range of five completed candles</small>
      </>}
      <details>
        <summary style={{cursor:"pointer",marginTop:10}}>Prediction tracking · {data.locked?"Owner history":data.rows ? wins+" correct / "+scored+" scored":"History unavailable"}</summary>
        <p>Every 15 minutes the tracker checks 15m, 1h and 4h momentum against taker flow. Only directional watches are saved. The fourth 15m close is compared with the original mark, regardless of breakout. Flat and missing closes are excluded. This measures direction only.</p>
        {data.locked && <a className="text-link" href="/owner">View private history</a>}
        {data.rows?.length===0 && <small>No qualifying watches recorded yet.</small>}
        {data.rows?.slice(0,12).map((r,i)=><div key={r.until} className="between wrap">
          <small>{stamp(r.at)} · {r.side} · ${r.reference.toFixed(2)} → {r.final ? "$"+r.final : stamp(r.until)}</small>
          <b className={results[i]==="Correct"?"up":results[i]==="Miss"?"down":""}>{results[i]}</b>
        </div>)}
      </details>
    </>}
  </section>;
}
