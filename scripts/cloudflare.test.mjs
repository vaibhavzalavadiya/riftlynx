import assert from "node:assert/strict";
import test from "node:test";
import { allowJob, allowOwner, sessionCookie } from "../lib/access.ts";
import clock, { jobsFor } from "../cloudflare/collector.mjs";

test("Private access fails closed and rejects forged cookies and cross-origin writes", () => {
  const origin = "https://riftlynx.example";
  process.env.RIFTLYNX_SITE_URL = origin;
  delete process.env.CRON_SECRET;
  delete process.env.RIFTLYNX_OWNER_PASSWORD;
  const req = (headers = {}, method = "GET") => new Request(origin, { method, headers });
  assert.equal(allowJob(req({ authorization: "Bearer undefined" })), false);
  assert.equal(allowOwner(req()), false);
  process.env.CRON_SECRET = "fixture";
  assert.equal(allowJob(req({ authorization: "Bearer fixture" })), true);
  process.env.RIFTLYNX_OWNER_PASSWORD = "test-only";
  assert.equal(sessionCookie("wrong"), null);
  const header = sessionCookie("test-only");
  assert.match(header, /HttpOnly; Secure; SameSite=Strict/);
  assert.doesNotMatch(header, /test-only/);
  const cookie = header.split(";")[0];
  assert.equal(allowOwner(req({ cookie })), true);
  assert.equal(allowOwner(req({ cookie: cookie + "x" })), false);
  assert.equal(allowOwner(req({ cookie, origin }, "POST")), true);
  assert.equal(allowOwner(req({ cookie, origin: "https://evil.example" }, "POST")), false);
  assert.equal(allowJob(req({ cookie })), false);
  process.env.RIFTLYNX_OWNER_PASSWORD = "rotated";
  assert.equal(allowOwner(req({ cookie })), false);
});

test("Only collection runs automatically and no job can follow redirects", async () => {
  const jobs = new Set();
  const env = { CRON_SECRET: "test-only", RIFTLYNX: { fetch: async (url, opts) => {
    assert.equal(opts.redirect, "manual");
    assert.equal(opts.headers.Authorization, "Bearer test-only");
    assert.equal(opts.method, "GET");
    assert.match(new URL(url).pathname, /^\/api\/ingest\//);
    jobs.add(url.split("/").pop());
    return Response.json({ok:true});
  }}};
  for(let min=0; min<60; min+=5) await clock.scheduled({scheduledTime:min*60000}, env);
  assert.deepEqual([...jobs].sort(), ["crypto","eia","equities","india-macro","macro","metals","top-gainers"]);
  assert.ok(jobsFor(0,true).includes("volume-scanner"));
  await assert.rejects(clock.scheduled({scheduledTime:0},{}), /Missing scheduler secret/);
});
