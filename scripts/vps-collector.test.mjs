import test from "node:test";
import assert from "node:assert/strict";
import { collect } from "./vps-collector.mjs";

test("VPS collection requires a secret and targets only fixed market endpoints", async () => {
  await assert.rejects(collect({}, 0, assert.fail), /credential/);
  const seen = [];
  await collect({ CRON_SECRET: "x".repeat(40) }, 5 * 60000 + 8000, async (url, init) => {
    assert.equal(url.origin, "http://127.0.0.1:3000");
    assert.equal(init.redirect, "error");
    assert.equal(init.headers.Authorization, "Bearer " + "x".repeat(40));
    assert.equal(init.method, "GET");
    seen.push(url.pathname);
    return Response.json({ok:true});
  });
  assert.deepEqual(seen, ["/api/ingest/crypto","/api/ingest/macro","/api/ingest/india-macro"]);
});

test("failed collection is reported without exposing the upstream error body", async () => {
  await assert.rejects(collect({ CRON_SECRET: "x".repeat(40) }, 0, async () => {
    throw new Error("private provider data");
  }), {message: "Check collection for crypto, metals, equities"});
});

test("full hour only adds research POST jobs when enabled", async () => {
  for (const research of ["false", "true"]) {
    const jobs = new Set();
    for (let minute = 0; minute < 60; minute += 5) {
      await collect({ CRON_SECRET: "x".repeat(40), RESEARCH_TABLES_READY: research }, minute * 60000, async (url, init) => {
        jobs.add(init.method + " " + url.href);
        return Response.json({ok:true});
      });
    }
    const base = "http://127.0.0.1:3000/api/ingest/";
    const expected = ["crypto","macro","india-macro","metals","equities","eia","top-gainers"].map(name => "GET " + base + name);
    if (research === "true") expected.push("POST " + base + "delta-candles", "POST " + base + "volume-scanner");
    assert.deepEqual(jobs, new Set(expected));
  }
});

test("partial candle coverage reports gaps but still rejects provider failures", async () => {
  const env = { CRON_SECRET: "x".repeat(40), RESEARCH_TABLES_READY: "true" };
  const report = {ok:false, monitored:1, results:[{symbol:"BTCUSD", resolution:"15m", gaps:1, written:2, forming:true}],
    warnings:[], errors:[], unavailable:[], history:{errors:[]}};
  const cycle = () => collect(env, 0, async url => Response.json(url.pathname.endsWith("delta-candles") ? report : {ok:true}));
  await cycle();
  report.errors.push({symbol:"ETHUSD"});
  await assert.rejects(cycle(), /delta-candles/);
});
