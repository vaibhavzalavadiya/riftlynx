import test from "node:test";
import assert from "node:assert/strict";
import {outlook, supported, direction, trend, freshFlow, headlines} from "../lib/market-intelligence.ts";

test("only requested Delta instruments",()=>{
  for (const name of ["BTCUSD","XAUTUSD","OILUSD"]) assert.ok(supported(name));
  for (const name of ["ETHUSD","__proto__","toString",null]) assert.equal(supported(name),false);
});
test("closed bars only, with no missing intervals",()=>{
  const bars=new Map(Array.from({length:6},(_,i)=>[i*900,{resolution:"15m",close:i===5?200:100+i,volume:i===4?3:1,is_closed:i<5}]));
  const result=trend(bars,"15m",4501);
  assert.equal(result.changePct,4);
  assert.equal(result.volumeVsPrior4,3);
  assert.equal(direction([result,result,result]),"Up across timeframes");
  assert.equal(direction([result,{changePct:-1},result]),"Mixed or flat");
  bars.delete(900);
  assert.equal(trend(bars,"15m",4501),null);
});
test("discard stale flow and require a current mark",()=>{
  const now=180000;
  const f={position:{at:now},funding:{at:1},tape:{at:now,first:1},depth:{at:1}};
  assert.deepEqual(freshFlow(f,now),{position:f.position,trades:null,depth:null,funding:null});
  assert.equal(freshFlow(f,now+91000),null);
});
test("filter stale, unrelated, duplicate and future headlines and reject unsafe links",()=>{
  const now=Date.now();
  const story=(headline,offset=0)=>({headline,published_at:new Date(now+offset).toISOString(),url:"javascript:alert(1)"});
  const results=headlines([story("Goldman"),story("Gold jumps"),story("Gold jumps"),story("Gold falls",10000),story("Gold weekly",-90000000)],"XAUTUSD",now);
  assert.equal(results.length,1);
  assert.equal(results[0].url,null);
});

test("next direction requires agreement and keeps breakout levels tied to closed 15m bars",()=>{
  const frames=["4h","15m","1h"].map(interval=>({interval,changePct:1,high:interval==="15m"?22:30,low:19,end:9000}));
  assert.deepEqual(outlook(frames,60),{side:"Upside lean",reason:"All three timeframes and recent taker flow agree.",upper:22,lower:19,window:"Next four 15m closes",until:12600000});
  assert.equal(outlook(frames,45).side,"No clear side");
  assert.equal(outlook(frames).side,"No clear side");
  assert.equal(outlook(frames.slice(1),60),null);
  frames[0].changePct=-1;
  assert.equal(outlook(frames,60).side,"No clear side");
  assert.equal(outlook(frames.map(t=>({...t,changePct:-1})),40).side,"Downside lean");
});

import {propose,track,outcome} from "../lib/paper.ts";
import clock from "../cloudflare/paper-clock.mjs";
test("paper scenarios abstain on thin flow and preserve original predictions",()=>{
  const at=1800000000000, until=at+3600000;
  const scenario={side:"Upside lean",upper:102,lower:95,until,reason:"Aligned"};
  assert.equal(propose(at,100,scenario,4).prediction,null);
  assert.equal(propose(at,103,scenario,8).prediction,null);
  const p=propose(at,100,scenario,8).prediction;
  assert.equal(p.trigger,102);
  const rows=track([p],{...p,reference:101},{[until]:104},at);
  assert.deepEqual(rows,[p]);
  assert.equal(outcome(rows[0],at),"Pending");
  assert.equal(outcome(track(rows,null,{[until+900000]:105},until+900000)[0],until),"No close");
  assert.equal(outcome(track(rows,null,{[until]:101},until)[0],until),"Correct");
  assert.equal(outcome({...p,side:"Down",final:101},until),"Miss");
  assert.equal(outcome({...p,final:100},until),"Flat");
});
test("scheduled paper checks only call three fixed setup endpoints",async()=>{
  const calls=[];
  await clock.scheduled({}, {CRON_SECRET:"test",RIFTLYNX:{fetch:async(url,opts)=>{
    calls.push(new URL(url).pathname+new URL(url).search);
    assert.equal(opts.method,"POST");
    return Response.json({saved:0});
  }}});
  assert.deepEqual(calls,["BTCUSD","XAUTUSD","OILUSD"].map(s=>"/api/research/setups?symbol="+s));
});

import {journal,accuracy} from "../lib/paper.ts";
test("paper journal needs confirmation before expiry and charges both legs",()=>{
  const p={at:1,until:3600000,side:"Up",trigger:101,invalidation:95,reference:100};
  const row={...p,path:{900000:102,1800000:101,2700000:101,3600000:102}};
  assert.equal(journal(row,0).state,"Watching");
  assert.equal(journal(row,900000).state,"Open");
  assert.ok(Math.abs(journal(row,3600000).net+0.14)<1e-10);
  assert.equal(journal(p,3600000).state,"Incomplete");
  assert.equal(journal({...row,path:{...row.path,900000:101}},3600000).state,"Expired");
  assert.equal(journal({...row,path:{...row.path,900000:94}},3600000).state,"Invalidated");
  assert.equal(journal({...row,side:"Down",trigger:103,invalidation:105,path:{900000:102,1800000:106}},1800000).state,"Stopped");
});
test("accuracy excludes unscored outcomes and recorded closes cannot be replaced",()=>{
  const p={at:1,until:3600000,side:"Down",reference:100};
  const [row]=track([p],null,{900000:99,3600000:95},3600000);
  assert.equal(track([row],null,{900000:105},3600000)[0].path[900000],99);
  assert.deepEqual(accuracy([row,p,{...p,final:100},{...p,final:101},{...p,until:4500000}],3600000),{percent:50,correct:1,scored:2});
  assert.equal(accuracy([],0).percent,null);
});
