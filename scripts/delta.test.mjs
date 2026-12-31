import test from "node:test";
import assert from "node:assert/strict";
import { collectDelta, deltaPublic, syncSeries, rankCrypto } from "../lib/delta.ts";

const series = { symbol: "BTCUSD", resolution: "4h" };
const step = 14400;
const now = 100000 * step;
const response = result => Response.json({ success: true, result });
const bar = time => ({ time, open: "2", high: 4, low: 1, close: 3, volume: 0 });

test("backfill, duplicate updates, gap recovery and closing on the next boundary", async () => {
  const rows = new Map();
  const store = {
    closed: async () => [...rows.values()].filter(r => r.is_closed).map(r => r.open_time),
    save: async batch => batch.forEach(r => rows.set(r.open_time, r)),
  };
  const history = Array.from({ length: 43 }, (_, i) => bar(now - i * step));
  const missing = history.splice(10, 1)[0];
  const initial = await syncSeries(store, series, now + 10, async url => {
    assert.equal(url.searchParams.get("start"), String(now - 42 * step));
    return response([...history, { ...bar(now), volume: 5 }]);
  });
  assert.equal(initial.gaps, 1);
  assert.equal(rows.size, 42);
  assert.equal(rows.get(now).volume, 5);
  assert.equal(rows.get(now).is_closed, false);
  const repaired = await syncSeries(store, series, now + step, async url => {
    assert.equal(url.searchParams.get("start"), String(missing.time));
    return response([bar(now + step), bar(now), missing]);
  });
  assert.equal(repaired.gaps, 0);
  assert.equal(rows.get(now).is_closed, true);
  assert.equal(rows.get(now + step).is_closed, false);
  await syncSeries(store, series, now + step + 1, async url => {
    assert.equal(url.searchParams.get("start"), String(now));
    return response([bar(now), bar(now + step)]);
  });
  assert.equal(rows.size, 44);
});

test("bad timestamps, prices and volume cannot reach storage", async () => {
  const store = { closed: async () => [], save: assert.fail };
  for (const invalid of [bar(now * 1000), bar(now + 1), { ...bar(now), low: 3 },
    { ...bar(now), volume: null }, { ...bar(now), close: "NaN" }]) {
    await assert.rejects(syncSeries(store, series, now, async () => response([invalid])), /Invalid/);
  }
});

test("retries rate limits but stops on a permanent error", async () => {
  let calls = 0;
  await assert.rejects(deltaPublic("/v2/tickers", {}, async () =>
    new Response(null, { status: ++calls === 1 ? 429 : 400 })), /400/);
  assert.equal(calls, 2);
});

test("only listed perpetuals, with distinct intervals and isolated failures", async () => {
  const seen = [];
  const report = await collectDelta({ ...memory(), closed: async () => [], save: async () => {} }, async url => {
    if (url.pathname === "/v2/products") return response([]);
    if (url.pathname === "/v2/tickers") return response([
      ticker("BTCUSD"), ticker("OILUSD", 10, "tradfi"),
      { symbol: "ETHUSD", contract_type: "call_options" },
    ]);
    const { symbol, resolution, end } = Object.fromEntries(url.searchParams);
    seen.push(symbol + resolution);
    if (resolution === "4h") return new Response(null, { status: 400 });
    const interval = resolution === "1h" ? 3600 : 900;
    return response([bar(end - end % interval)]);
  });
  assert.deepEqual(seen.sort(), ["BTCUSD15m", "BTCUSD4h", "OILUSD15m", "OILUSD1h"]);
  assert.equal(report.errors.length, 1);
  assert.equal(report.results.length, 3);
  assert.ok(report.unavailable.includes("ETHUSD"));
  assert.equal(report.ok, false);
});

function ticker(symbol, turnover_usd = 100, top_tag = "crypto") {
  return { symbol, turnover_usd, top_tag, product_trading_status: "operational",
    contract_type: "perpetual_futures" };
}

function memory() {
  const pages = new Map();
  const candles = new Map();
  return {
    previous: async () => [],
    monitor: async () => {},
    pages: async () => [...pages.values()],
    checkpoint: async p => pages.set([p.symbol, p.resolution, p.page_start].join(), p),
    closed: async (s, start, end) => [...candles.values()].filter(r =>
      r.symbol === s.symbol && r.resolution === s.resolution && r.is_closed &&
      r.open_time >= start && r.open_time < end).map(r => r.open_time),
    save: async rows => rows.forEach(r => candles.set([r.symbol, r.resolution, r.open_time].join(), r)),
  };
}

test("promotion retains top-ten incumbents, demotes exits and excludes non-crypto", () => {
  const list = Array.from({ length: 12 }, (_, i) => ticker("C" + i, String(100 - i)));
  list.push(ticker("BTCUSD"), ticker("POOR", null), ticker("PAXGUSD", 999, "tradfi"),
    { ...ticker("HALT"), product_trading_status: "halted" },
    { ...ticker("OPT"), contract_type: "call_options" });
  const ranked = rankCrypto(list, ["C9", "C10", "POOR"], now);
  assert.equal(ranked.length, 14);
  assert.equal(ranked.find(t => t.symbol === "BTCUSD").tier, "core");
  assert.deepEqual(ranked.filter(t => t.tier === "promoted").map(t => t.symbol),
    ["C0", "C1", "C2", "C3", "C9"]);
  assert.equal(ranked.find(t => t.symbol === "C10").tier, "light");
});

test("90-day history resumes in bounded batches and retries incomplete pages", async () => {
  const store = memory();
  const week = 604800;
  const epoch = 2500 * week + 86400;
  const launch = epoch - 100 * 86400;
  const calls = [];
  let partial = true;
  const request = async url => {
    if (url.pathname === "/v2/tickers") return response([ticker("NEWUSD")]);
    if (url.pathname === "/v2/products") {
      if (!url.searchParams.has("after")) return Response.json({ success: true, result: [], meta: { after: "next" } });
      return response([{ ...ticker("NEWUSD"), state: "live", launch_time: new Date(launch * 1000).toISOString() }]);
    }
    const { start, end, resolution } = Object.fromEntries(url.searchParams);
    const interval = resolution === "15m" ? 900 : 14400;
    const bars = [];
    for (let t = +start; t <= +end; t += interval) bars.push(bar(t));
    if (+end < epoch) {
      calls.push(start + resolution);
      if (partial) {
        bars.shift();
        partial = false;
      }
    }
    return response(bars);
  };
  const first = await collectDelta(store, request, epoch);
  assert.deepEqual(first.promoted, ["NEWUSD"]);
  assert.equal(first.history.completed, 7);
  assert.equal(calls.length, 8);
  for (let i = 1; i <= 4; i++) {
    const next = await collectDelta(store, request, epoch + i * 300);
    assert.equal(next.history.deferred, 1);
  }
  assert.equal(calls.length, 26);
  assert.equal(new Set(calls).size, 26);
  const repaired = await collectDelta(store, request, epoch + 21600);
  assert.equal(repaired.history.remaining, 0);
  assert.equal(calls.length, 27);
  assert.equal(calls.at(-1), calls[0]);
  assert.ok(Math.min(...(await store.pages()).map(p => p.page_start)) <= epoch - 90 * 86400);
});

test("new listing never requests pre-launch weeks", async () => {
  const store = memory();
  const epoch = 2500 * 604800 + 86400;
  const launch = epoch - 3600;
  const report = await collectDelta(store, async url => {
    if (url.pathname === "/v2/tickers") return response([ticker("BTCUSD")]);
    if (url.pathname === "/v2/products") return response([{ ...ticker("BTCUSD"),
      state: "live", launch_time: new Date(launch * 1000).toISOString() }]);
    const { start, resolution } = Object.fromEntries(url.searchParams);
    const interval = resolution === "15m" ? 900 : 14400;
    assert.equal(+start, launch - launch % interval);
    return response([bar(epoch)]);
  }, epoch);
  assert.equal(report.errors.length, 0);
  assert.equal(report.history.remaining, 0);
  assert.equal((await store.pages()).length, 0);
});
