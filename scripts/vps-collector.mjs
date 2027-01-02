// One cycle per systemd timer activation. No HTTP listener, database or exchange keys.
import { pathToFileURL } from "node:url";
import clock from "../cloudflare/collector.mjs";

const origin = "https://riftlynx.vaibhavzalavadiya3.workers.dev";

const marketPaths = new Set([
  "crypto", "metals", "equities", "macro", "india-macro", "eia", "top-gainers",
  "delta-candles", "volume-scanner",
].map(job => "/api/ingest/" + job));

export async function collect(env, now = Date.now(), request = fetch) {
  if (!env.CRON_SECRET || env.CRON_SECRET.length < 32) throw new Error("Missing scheduler credential");
  const scheduledTime = Math.floor(now / 300000) * 300000;
  await clock.scheduled({ scheduledTime }, {
    CRON_SECRET: env.CRON_SECRET,
    RESEARCH_TABLES_READY: env.RESEARCH_TABLES_READY,
    RIFTLYNX: {
      fetch(url, options) {
        const target = new URL(url);
        if (target.origin !== origin || !marketPaths.has(target.pathname) || target.search || target.hash) {
          throw new Error("Unexpected collection destination");
        }
        const local = new URL(target.pathname, "http://127.0.0.1:3000");
        const timeout = {
          "/api/ingest/delta-candles": 90000,
          "/api/ingest/volume-scanner": 55000,
          "/api/ingest/top-gainers": 60000,
        }[local.pathname] ?? 40000;
        return request(local, { ...options, redirect: "error", signal: AbortSignal.timeout(timeout) });
      },
    },
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  collect(process.env).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
