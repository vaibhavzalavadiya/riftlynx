import assert from "node:assert/strict";
import test from "node:test";
import { scanVolume } from "../lib/volume-scanner.ts";
import { rankCrypto } from "../lib/delta.ts";

const boundary = 14400 * 100000;
const open = boundary - 14400;
function fixture(volume = 600, mean = 100) {
  const rows = new Map();
  const bars = new Map();
  const follow = new Map();
  const calls = [];
  for (let i = 0; i <= 26; i++) {
    const t = open - i * 14400;
    bars.set(t, { open_time: t, symbol: "ABCUSD", resolution: "4h", is_closed: true,
      volume: i === 0 ? volume : i > 20 ? 99999 : mean, high: 110, low: 90 });
  }
  for (let i = -1; i <= 4; i++) {
    const t = boundary + i * 900;
    follow.set(t, { open_time: t, symbol: "ABCUSD", resolution: "15m", is_closed: true,
      close: i < 0 || i === 4 ? 150 : 100, high: 150, low: 50 });
  }
  const store = {
    recent: async () => structuredClone([...rows.values()]),
    save: async batch => batch.forEach(r => rows.set(r.spike_open, structuredClone(r))),
  };
  const load = async ({ resolution }, start, end) => {
    calls.push({ resolution, start, end });
    return resolution === "4h" ? bars : follow;
  };
  const run = seconds => scanVolume(["ABCUSD", "ABCUSD"], store, load, boundary + seconds);
  return { run, calls, rows, bars, follow };
}

test("exactly 6x the prior 20 bars qualifies, excludes spike, padding and forming follow-up", async () => {
  const f = fixture();
  const r = await f.run(899);
  assert.equal(r.events[0].status, "pending");
  assert.equal(r.events[0].mean_volume, 100);
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].end, boundary - 1);
  assert.equal((await f.run(899)).evaluated, 0);
  for (const quiet of [fixture(599), fixture(1000, 0)]) {
    assert.equal((await quiet.run(3600)).events.length, 0);
    assert.equal(quiet.rows.get(open).status, "quiet");
    assert.equal(quiet.calls.length, 1);
  }
});

test("first closed breakout wins in either direction and survives repeat polls", async () => {
  for (const [price, direction] of [[111, "up"], [89, "down"]]) {
    const f = fixture();
    f.follow.get(boundary).close = 110;
    f.follow.get(boundary + 900).close = price;
    f.follow.get(boundary + 1800).close = 200 - price;
    await f.run(0);
    assert.equal((await f.run(900)).events[0].status, "pending");
    assert.equal((await f.run(1200)).evaluated, 0);
    const [hit] = (await f.run(3600)).events;
    assert.equal(hit.direction, direction);
    assert.equal(hit.confirmation_close, boundary + 1800);
    assert.equal(hit.confirmation_price, price);
    assert.equal(hit.status, "confirmed");
    assert.equal((await f.run(4000)).evaluated, 0);
    assert.equal(f.rows.size, 1);
  }
});

test("wicks, equal closes, earlier and late breakouts do not confirm", async () => {
  const f = fixture();
  f.follow.get(boundary).close = 90;
  assert.equal((await f.run(3599)).events[0].status, "pending");
  assert.equal((await f.run(4500)).events[0].status, "expired");
  assert.equal(f.calls.at(-1).end, boundary + 3599);
});

test("missing or forming bars block decisions until repaired", async () => {
  const f = fixture();
  f.bars.get(open).is_closed = false;
  assert.equal((await f.run(0)).ok, false);
  assert.equal(f.rows.size, 0);
  f.bars.get(open).is_closed = true;
  const first = f.follow.get(boundary);
  f.follow.delete(boundary);
  f.follow.get(boundary + 900).close = 111;
  assert.equal((await f.run(1800)).ok, false);
  assert.equal(f.rows.get(open).status, "pending");
  f.follow.set(boundary, first);
  assert.equal((await f.run(1800)).events[0].direction, "up");
});

test("light crypto eligible, commodity and equity perpetuals excluded", () => {
  const tickers = ["ABCUSD","OILUSD","SILVERUSD","XAUTUSD","PAXGUSD","TSLABUSD"].map(symbol =>
    ({ symbol, contract_type: "perpetual_futures", product_trading_status: "operational",
      top_tag: ["PAXGUSD","TSLABUSD"].includes(symbol) ? "tradfi" : "crypto" }));
  assert.deepEqual(rankCrypto(tickers, [], boundary).map(t => [t.symbol,t.tier]), [["ABCUSD","light"]]);
});

test("unresolved pending scans become incomplete after a day", async () => {
  const f = fixture();
  await f.run(0);
  await f.run(86400);
  assert.equal(f.rows.get(open).status, "incomplete");
  assert.equal(f.rows.get(open).direction, null);
});
