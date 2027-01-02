import test from "node:test";
import assert from "node:assert/strict";
import {supported, direction, trend, freshFlow, headlines} from "../lib/market-intelligence.ts";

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
