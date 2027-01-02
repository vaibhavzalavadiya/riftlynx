"use client";

import { useEffect, useState } from "react";
import { useResource } from "../workspace/common";
import { accuracy, journal, outcome, type Prediction } from "@/lib/paper";
import { intervals, type SymbolKey, type trend } from "@/lib/market-intelligence";

type Report = {
  at:number; reason:string; prediction:Prediction|null; rows?:Prediction[]|null; locked?:boolean;
  trends:ReturnType<typeof trend>[]; mark?:number; book?:number; trade?:number; buy?:number; count:number;
};
type Costs = {at:number; daily:number|null; monthly:number|null; total:number|null; remaining:number|null};
const stamp = (ms:number) => new Date(ms).toISOString().slice(5,16).replace("T"," ")+" UTC";
const money = (n:number|null, places=2) => n==null ? "Unavailable" : (n<0?"−":"")+"$"+Math.abs(n).toFixed(places);

function Billing() {
  const {data,failed,reload}=useResource<Costs>("/api/research/costs",300000);
  return <div className="billing">
    <div className="between wrap"><strong>AI cost monitor</strong>
      <button className="text-link" onClick={reload}>Refresh usage</button></div>
    {failed ? <small>Usage unavailable</small> : !data ? <small>Checking usage…</small> : <>
      <div className="readings">
        <div>Today<b>{money(data.daily,5)}</b></div>
        <div>This month<b>{money(data.monthly,5)}</b></div>
        <div>Key lifetime<b>{money(data.total,4)}</b></div>
        <div>Account left<b>{money(data.remaining,4)}</b></div>
      </div>
      <small>OpenRouter · {stamp(data.at)} · Usage includes all apps sharing this key. Balance is account-wide.</small>
    </>}
  </div>;
}

function History({rows,at}:{rows:Prediction[];at:number}) {
  const [limit,setLimit]=useState(8);
  const stats=accuracy(rows,at);
  const entries=rows.map(p=>journal(p,at));
  const closed=entries.filter(j=>j.net!=null);
  const net=closed.reduce((sum,j)=>sum+j.net!,0);
  return <details>
    <summary>Prediction accuracy · {stats.percent==null?"Unscored":stats.percent.toFixed(1)+"%"} ({stats.correct}/{stats.scored}) · Paper journal · {closed.length} closed {closed.length?" · "+money(net):""}</summary>
    <p>Direction compares the original mark with the fourth 15m close, even without confirmation. Flat, missing and pending results are excluded. {stats.scored<30 && "Small sample. Treat results as preliminary."}</p>
    <p>Each watch simulates $100 independently. Enter at the first confirming 15m close before expiry. Exit at an invalidating close or expiry. Estimates include 0.05% fees and 0.02% slippage per side, excluding funding. Overlapping results are not portfolio returns.</p>
    <small>{rows.length} saved watches · Latest 250 retained · Incomplete means a required close is missing.</small>
    {rows.slice(0,limit).map((r,i)=>{
      const j=entries[i];
      return <article key={r.until}>
        <div className="between wrap"><b>{r.side} · {stamp(r.at)}</b><span>{outcome(r,at)} · {j.state} {j.net!=null && <b className={j.net>=0?"up":"down"}>{money(j.net)}</b>}</span></div>
        <small>Mark {money(r.reference)} → {r.final?money(r.final):stamp(r.until)} · Trigger {money(r.trigger)} · Invalid {money(r.invalidation)}</small>
        {j.entry && <div>Entry {money(j.entry.price)} · {stamp(j.entry.at)}
          {j.exit && <> → Exit {money(j.exit.price)} · {stamp(j.exit.at)}</>}</div>}
      </article>;
    })}
    {limit<rows.length && <button onClick={()=>setLimit(limit+20)}>Show older watches</button>}
  </details>;
}

export function SetupPanel({symbol}:{symbol:SymbolKey}) {
  const {data,failed,reload}=useResource<Report>("/api/research/setups?symbol="+symbol,20000);
  const [now,setNow]=useState(0);
  useEffect(()=>{
    setNow(Date.now());
    const timer=setInterval(()=>setNow(Date.now()),1000);
    return ()=>clearInterval(timer);
  },[]);
  const sources=[["Mark",data?.mark],["Book",data?.book],["Last trade",data?.trade]] as const;
  const stale=(t?:number)=>!t || now-t>30000 || now-t< -5000;
  const outdated=failed || stale(data?.at) || sources.some(([,t])=>stale(t)) ||
    data?.trends?.length!==3 || data.trends.some(t=>!t || now>=(t.end+intervals[t.interval])*1000);
  const p=outdated?null:data?.prediction;
  return <section className="panel detail decision">
    <div className="between wrap">
      <h2>Trading decision · {symbol}</h2>
      <small>Paper only · AI on demand</small>
    </div>
    {failed && <button onClick={reload}>Refresh failed · Retry</button>}
    {!data ? !failed && <p>Checking market…</p> : <>
      <p><strong className={p?(p.side==="Up"?"up":"down"):""}>{p?p.side+"side watch":"Wait"}</strong> · {outdated?"Missing or stale data. Waiting for fresh quotes and completed candles.":data.reason}</p>
      <div className="readings">
        {Object.keys(intervals).map(key=>{
          const t=data.trends?.find(item=>item?.interval===key);
          return <div key={key} title={t?stamp(t.end*1000):undefined}>{key} momentum
            <b className={!t || outdated || !t.changePct?"":t.changePct>0?"up":"down"}>{t?t.changePct+"%":"—"}</b></div>;
        })}
        <div>Taker buys<b>{data.buy==null?"—":data.buy+"%"}</b></div>
      </div>
      {p && <div className="brief-trends">
        <div>Mark <b>{money(p.reference)}</b></div>
        <div>Confirm {p.side==="Up"?"above":"below"} <b>{money(p.trigger)}</b></div>
        <div>Invalid {p.side==="Up"?"below":"above"} <b>{money(p.invalidation)}</b></div>
      </div>}
      <div className="between wrap">
        <small>Data freshness · {sources.map(([name,t])=><span key={name} className={stale(t)?"down":""}>{name} {t?Math.max(0,Math.floor((now-t)/1000))+"s":"missing"} · </span>)}{outdated?"Check feeds":"Current"}</small>
        <button className="text-link" onClick={reload}>Refresh data</button>
      </div>
      <small>Momentum over four closed candles · {p?"15m close confirmation · Expires "+stamp(p.until):"Tracker samples every 15 minutes"}</small>
      {data.locked ? <p><a href="/owner" className="text-link">Owner sign-in · Accuracy, paper journal and AI costs</a></p> : <>
        {data.rows?<History rows={data.rows} at={data.at}/>:<p>History unavailable</p>}
        <Billing/>
      </>}
    </>}
  </section>;
}
