import assert from "node:assert/strict";
import test from "node:test";
import { fetchBars } from "../lib/delta.ts";
import { researchMarkets } from "../lib/research.ts";

const end = 100000 * 14400;
const keys = { XBTUSD: "XXBTZUSD", ETHUSD: "XETHZUSD", SOLUSD: "SOLUSD" };

function mock(resolution = "15m", mutate = () => {}) {
  const step = { "15m": 900, "1h": 3600, "4h": 14400 }[resolution];
  const urls = [];
  async function request(input) {
    const url = new URL(input);
    urls.push(url);
    const params = url.searchParams;
    const pair = params.get("pair");
    const symbol = params.get("symbol");
    const rows = [];
    for (let i = -1; i <= 96; i++) {
      const time = end + (i - 96) * step;
      const price = i === 96 ? 9999 : i < 0 ? 8888 : 100 + i % 2;
      if (pair) {
        rows.push([time, "100", "100", "100", "100", "100", "10", 12]);
      } else {
        rows.push({ time, open: price, high: price, low: price, close: price, volume: 25 });
      }
    }
    const override = mutate(pair || symbol, rows);
    if (override) return override;
    return pair ? Response.json({ error: [], result: { [keys[pair]]: rows, last: end - step } }) :
      Response.json({ success: true, result: rows.reverse() });
  }
  return { run: () => researchMarkets(fetchBars, request, end + 127, resolution), urls, step };
}

for (const resolution of ["15m", "1h", "4h"]) {
  test(resolution + " pairs UTC closes, excludes leading and forming rows and never pairs token contracts", async () => {
    const { run, urls, step } = mock(resolution);
    const report = await run();
    assert.equal(report.end, end);
    assert.equal(report.step, step);
    assert.equal(urls.length, 9);
    const spots = urls.filter(u => u.hostname === "api.kraken.com");
    assert.deepEqual(spots.map(u => u.searchParams.get("pair")), Object.keys(keys));
    assert.ok(spots.every(u => Number(u.searchParams.get("interval")) === step / 60));
    assert.ok(urls.filter(u => u.hostname !== "api.kraken.com").every(u =>
      u.pathname === "/v2/history/candles" && u.searchParams.get("resolution") === resolution &&
      Number(u.searchParams.get("end")) === end-1));
    assert.deepEqual(report.markets.map(m => m.symbol), ["BTCUSD", "ETHUSD", "SOLUSD", "XAUTUSD", "SILVERUSD", "OILUSD"]);
    for (const market of report.markets) {
      assert.equal(market.points.length, 96);
      assert.equal(market.points[0].time, end - 96 * step);
      assert.equal(market.points.at(-1).perp.close, 101);
      assert.equal(market.delta.missing, 0);
      assert.ok(Math.abs(market.daily - 1) < 1e-9);
      if (market.kraken) {
        assert.equal(market.kraken.last, end);
        assert.ok(Math.abs(market.points.at(-1).basis - 100) < 1e-9);
        assert.equal(market.move.change, 0);
      } else {
        assert.ok(market.points.every(p => p.cash === null && p.basis === null));
        assert.equal(market.move.spot, null);
        assert.equal(market.z, null);
      }
    }
  });
}

test("mid-window holes disable affected comparisons without dropping other feeds", async () => {
  const { run } = mock("15m", (symbol, rows) => {
    if (symbol === "XBTUSD" || symbol === "ETHUSD" && !Array.isArray(rows[0])) rows.splice(-3, 1);
  });
  const { markets: [btc,eth,sol], correlations } = await run();
  assert.equal(btc.kraken.current, true);
  assert.equal(btc.kraken.missing, 1);
  assert.equal(btc.move.change, null);
  assert.equal(btc.move.perp, 0);
  assert.equal(btc.z, null);
  assert.equal(eth.delta.missing, 1);
  assert.equal(eth.daily, null);
  assert.equal(eth.move, null);
  assert.equal(correlations[0][1], null);
  assert.ok(Math.abs(correlations[0][2] - 1) < 1e-9);
  assert.ok(sol.z > 0);
});

test("stale Kraken final bar is never treated as closed, invalid data and outages stay isolated", async () => {
  const { run } = mock("15m", (symbol, rows) => {
    if (symbol === "XBTUSD") rows.pop();
    if (symbol === "ETHUSD" && Array.isArray(rows[0])) rows[4][4] = "NaN";
    if (symbol === "SOLUSD" && !Array.isArray(rows[0])) return new Response(null, { status: 400 });
  });
  const { markets: [btc,eth,sol] } = await run();
  assert.equal(btc.kraken.last, end - 900);
  assert.equal(btc.kraken.current, false);
  assert.equal(btc.points.at(-1).basis, null);
  assert.equal(eth.kraken.error, true);
  assert.equal(eth.delta.current, true);
  assert.equal(sol.delta.error, true);
  assert.equal(sol.kraken.current, true);
  assert.equal(sol.points.at(-1).perp, null);
});

test("negative correlation, a flat reference and an independent basis baseline", async () => {
  const { run } = mock("1h", (symbol, rows) => {
    if (Array.isArray(rows[0])) return;
    for (const row of rows) {
      if (symbol === "ETHUSD" && row.close <= 101) row.close = 201 - row.close;
      if (symbol === "SOLUSD") row.close = 100;
      if (symbol === "BTCUSD" && row.time === end - 3600) row.close = 110;
      row.open = row.high = row.low = row.close;
    }
  });
  const { markets: [btc,,sol], correlations } = await run();
  assert.ok(Math.abs(correlations[1][3] + 1) < 1e-9);
  assert.equal(correlations[2][3], null);
  assert.equal(sol.z, null);
  const mean = 47 * 100 / 95;
  const sd = Math.sqrt((48 * mean ** 2 + 47 * (100 - mean) ** 2) / 94);
  assert.ok(Math.abs(btc.z - (1000 - mean) / sd) < 1e-9);
  assert.ok(Math.abs(btc.move.change - 900) < 1e-9);
});

test("zero-trade closes do not create apparent price gaps or false correlations", async () => {
  const { run } = mock("1h", (symbol, rows) => {
    if (symbol === "XBTUSD") rows.at(-2)[7] = 0;
    if (symbol === "OILUSD") rows.at(-2).volume = 0;
  });
  const { markets, correlations } = await run();
  const btc = markets[0], oil = markets[5];
  assert.equal(btc.kraken.missing, 0);
  assert.equal(btc.kraken.inactive, 1);
  assert.equal(btc.kraken.current, false);
  assert.equal(btc.points.at(-1).basis, null);
  assert.equal(btc.z, null);
  assert.equal(oil.delta.inactive, 1);
  assert.equal(oil.daily, null);
  assert.equal(correlations[0][5], null);
  assert.ok(correlations[0][1] > 0.99);
});
