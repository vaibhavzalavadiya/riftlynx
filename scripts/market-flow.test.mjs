import test from "node:test";
import assert from "node:assert/strict";
import { deltaDetail, fundingLabel } from "../lib/delta.ts";
import { flowSession, readFlow, subscription } from "../lib/market-flow.ts";
import { analyzeFlow } from "../lib/flow-analysis.ts";

const now = 1_800_000_000_000;
const symbol = "BTCUSD";
const at = now * 1000;
const trade = (i, buy, price, size = 2) => ({
  symbol, buyer_role: buy ? "taker" : "maker", seller_role: buy ? "maker" : "taker",
  timestamp: at - i * 1e6, price: String(price), size,
});

function data() {
  const side = direction => Array.from({ length: 12 }, (_, i) => ({
    price: String(100 + direction * (i + 1) / 100), size: direction > 0 ? 5 : 10, depth: "999999",
  })).reverse();
  return {
    trades: Array.from({ length: 12 }, (_, i) => trade(i, i < 9, 100 + (11-i) / 100)),
    l2orderbook: { symbol, buy: side(-1), sell: side(1), last_updated_at: at },
    tickers: { symbol, contract_type: "perpetual_futures", product_trading_status: "operational",
      mark_price: "100.12", spot_price: "100", timestamp: at, oi_contracts: "150",
      oi_change_usd_6h: "-5.2", oi_value_usd: "15018", funding_rate: "0.01" },
    products: { symbol, contract_type: "perpetual_futures", product_specs: { rate_exchange_interval: 14400 } },
  };
}
function read(rows = data()) {
  return readFlow(symbol, async kind => rows[kind], () => now);
}
const liveTrade = (time, role, size) => ({ type: "trades", sy: symbol, t: time * 1000, r: role, s: size, p: "100" });
const ticker = (time, n, price) => ({ type: "ticker", sy: symbol, sp: "100", ts: time * 1000,
  d: [{ s: symbol, m: String(price), oi: [String(n), "55"] }] });

test("only public read paths and four public subscription channels", async () => {
  const raw = data();
  const paths = [];
  const result = await readFlow(symbol, (kind, s) => deltaDetail(kind, s, async (url, options) => {
    paths.push(url.pathname + url.search);
    assert.equal(options.method ?? "GET", "GET");
    assert.deepEqual(options.headers, { Accept: "application/json", "User-Agent": "Riftlynx/1.0 (public market data)" });
    return Response.json({ success: true, result: raw[kind] });
  }), () => now);
  assert.equal(result.tape.count, 12);
  assert.deepEqual(paths.sort(), ["/v2/l2orderbook/BTCUSD?depth=10", "/v2/products/BTCUSD", "/v2/tickers/BTCUSD", "/v2/trades/BTCUSD"]);
  await assert.rejects(deltaDetail("tickers", "../orders", assert.fail), /Invalid/);
  const msg = JSON.parse(subscription(symbol));
  assert.equal(msg.type, "subscribe");
  assert.deepEqual(msg.payload.channels.map(c => c.name), ["trades", "ob_l2", "ticker", "funding_rate"]);
});

test("trade direction, sorted symmetric book depth, spread, OI and funding units", async () => {
  const r = await read();
  assert.equal(r.tape.buys, 18);
  assert.equal(r.tape.sells, 6);
  assert.equal(r.tape.delta, 12);
  assert.equal(r.tape.at - r.tape.first, 11000);
  assert.ok(Math.abs(r.tape.moveBp - 11) < 1e-8);
  assert.equal(r.depth.bids[0].price, 99.99);
  assert.equal(r.depth.asks[0].price, 100.01);
  assert.equal(r.depth.bidSize, 100);
  assert.equal(r.depth.askSize, 50);
  assert.ok(Math.abs(r.depth.spreadBp - 2) < 1e-8);
  assert.equal(r.depth.imbalance, 1/3);
  assert.equal(r.position.contracts, 150);
  assert.equal(r.position.usd6h, -5.2);
  assert.equal(r.oiUsd, 15018);
  assert.equal(r.funding.hours, 4);
  assert.equal(fundingLabel(r.funding.percent), "0.01000%");
  assert.equal(fundingLabel(null), "N/A");
});

test("partial failures and wrong symbols cannot produce invented values", async () => {
  const raw = data();
  raw.trades[0].seller_role = "taker";
  raw.l2orderbook.buy[0].price = "105";
  raw.tickers.funding_rate = "";
  const r = await read(raw);
  assert.equal(r.tape, null);
  assert.equal(r.depth, null);
  assert.equal(r.funding, null);
  assert.equal(r.position.contracts, 150);
  const failed = await readFlow(symbol, async k => {
    if (k === "products") throw new Error("unavailable");
    return data()[k];
  }, () => now);
  assert.equal(failed.funding.hours, null);
  assert.equal(failed.funding.percent, 0.01);
  assert.equal(flowSession("ETHUSD").view(failed, now).position, null);
});

test("rolling flow never adds REST duplicates, handles simultaneous prints and resets CVD per connection", async () => {
  const s = flowSession(symbol);
  const snapshot = await read();
  assert.equal(s.view(snapshot, now).cvd, 0);
  assert.equal(s.ingest({ ...liveTrade(now, "t", 3), sy: "ETHUSD" }, now), false);
  s.ingest(liveTrade(now, "t", 5), now);
  s.ingest(liveTrade(now, "m", 2), now);
  s.ingest(liveTrade(now + 2000, "m", 1), now + 2000);
  const r = s.view(snapshot, now + 2000);
  assert.equal(r.prints, 3);
  assert.equal(r.tape.count, 3);
  assert.equal(r.cvd, 2);
  assert.equal(r.tape.delta, 2);
  const later = s.view(null, now + 60000);
  assert.equal(later.tape.delta, -1);
  assert.equal(later.cvd, 2);
  assert.equal(flowSession(symbol).view(snapshot, now).cvd, 0);
});

test("out-of-order book, funding and ticker updates cannot overwrite newer observations", () => {
  const s = flowSession(symbol);
  const b = { type: "ob_l2", ts: at, sy: symbol, a: [["102", "10"]], b: [["101", "8"]] };
  const f = { type: "funding_rate", ts: at, sy: symbol, fr: -0.01, fi: 28800 };
  s.ingest(b, now);
  s.ingest(f, now);
  s.ingest(ticker(now, 100, 100), now);
  assert.equal(s.ingest({ ...b, ts: at-1000, b: [["99","1"]] }, now), false);
  assert.equal(s.ingest({ ...f, ts: at-1000, fr: 100 }, now), false);
  assert.equal(s.ingest(ticker(now-5000, 5, 10), now), false);
  s.ingest(ticker(now+15000, 90, 102), now+15000);
  const v = s.view(null, now+15000);
  assert.equal(v.depth.bidSize, 8);
  assert.equal(v.funding.percent, -0.01);
  assert.equal(v.funding.hours, 8);
  assert.equal(v.trend.contracts, -10);
  assert.equal(v.trend.seconds, 15);
  assert.match(analyzeFlow(v).positioning, /Short covering/);
  assert.match(analyzeFlow(v).carry, /opposite sign/);
  assert.equal(analyzeFlow(s.view(null, now+140000)).premium, null);
});

test("scenarios distinguish absorption, disagreement, concentration and stale evidence", async () => {
  const s = flowSession(symbol);
  const observations = data();
  async function title() {
    return analyzeFlow(s.view(await read(observations), now)).reading.title;
  }
  assert.equal(await title(), "Price followed taker flow");
  for (const row of observations.trades) row.price = 100;
  assert.equal(await title(), "Possible absorption");
  observations.trades[0].price = 99;
  assert.equal(await title(), "Price and flow disagree");
  observations.trades[0].size = 100;
  assert.equal(await title(), "One print dominates");
  const r = await read();
  assert.ok(analyzeFlow(s.view(r, now + 25000)).limited);
  observations.trades = observations.trades.slice(0, 2);
  assert.equal(await title(), "Insufficient comparable data");
});

test("malformed role, units and future timestamps cannot inflate delta", () => {
  const s = flowSession(symbol);
  for (const sample of [liveTrade(now, "?", 9), liveTrade(now, "t", -5), liveTrade(now+30000, "t", 5),
    liveTrade(now/1000, "m", 4)]) assert.equal(s.ingest(sample, now), false);
  const v = s.view(null, now);
  assert.equal(v.cvd, 0);
  assert.equal(v.rejected, 4);
});

test("depleted opposing depth changes the hypothesis only with matching levels and a wider spread", async () => {
  const session = flowSession(symbol);
  const before = data();
  before.l2orderbook.last_updated_at = at - 15000000;
  before.tickers.timestamp = at - 15000000;
  before.tickers.oi_contracts = "100";
  for (const ask of before.l2orderbook.sell) {
    ask.size = 15;
    ask.price = String(Number(ask.price) - 0.005);
  }
  session.view(await read(before), now - 15000);
  const next = session.view(await read(), now);
  assert.equal(next.trend.contracts, 50);
  assert.equal(next.liquidity.seconds, 15);
  assert.ok(next.liquidity.askPct < -60);
  assert.equal(analyzeFlow(next).reading.title, "Thinner opposing liquidity");
  const fewer = data();
  fewer.l2orderbook.buy = fewer.l2orderbook.buy.slice(3);
  fewer.l2orderbook.last_updated_at = at + 1000000;
  assert.equal(session.view(await read(fewer), now + 1000).liquidity, null);
});

test("unusable messages expire from the analysis window but remain in session diagnostics", async () => {
  const session = flowSession(symbol);
  session.ingest(liveTrade(now - 61000, "unknown", 1), now - 61000);
  const v = session.view(await read(), now);
  assert.equal(v.rejected, 1);
  assert.equal(v.recentReject, false);
  assert.equal(analyzeFlow(v).limited, false);
});

test("synchronized index moves separate common repricing from a local premium", () => {
  const s = flowSession(symbol);
  s.ingest(ticker(now, 100, 100), now);
  s.ingest({ ...ticker(now + 10000, 100, 101), sp: "101" }, now + 10000);
  const together = analyzeFlow(s.view(null, now + 10000));
  assert.match(together.reference, /broad repricing/);
  assert.match(together.positioning, /held steady/);
  s.ingest({ ...ticker(now + 20000, 125, 101), sp: "102" }, now + 20000);
  assert.match(analyzeFlow(s.view(null, now + 20000)).reference, /lagged/);
  assert.equal(analyzeFlow(s.view(null, now + 70000)).reference, null);
});

test("thin markets retain recent trades without stale volume or duplicate session CVD", async()=>{
  const raw=data();
  raw.trades=[trade(60,false,99,1000),trade(1,true,100,7)];
  const snap=await read(raw);
  assert.equal(snap.tape.delta,7);
  const session=flowSession(symbol);
  session.ingest(liveTrade(now-20000,"m",3),now-20000);
  assert.equal(session.view(snap,now).tape.delta,7);
  assert.equal(session.view(snap,now).cvd,-3);
  assert.equal(session.view(snap,now+61000).tape,null);
});
