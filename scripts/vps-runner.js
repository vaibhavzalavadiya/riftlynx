/**
 * Riftlynx 24/7 Autonomous Pipeline Runner
 * Runs under PM2 on the Ubuntu VPS.
 * Periodically triggers ingestion, enrichment, embedding, and market connection engines.
 */

const http = require("http");

const BASE_URL = process.env.APP_URL || "http://localhost:3000";
const CRON_SECRET = process.env.CRON_SECRET;

// Scheduling Intervals
const INGEST_INTERVAL_MS = 5 * 60 * 1000;   // Ingest every 5 minutes
const ENRICH_INTERVAL_MS = 5 * 60 * 1000;   // Enrich every 5 minutes
const CONNECT_INTERVAL_MS = 10 * 60 * 1000; // Connect dots every 10 minutes

function log(msg) {
  const time = new Date().toISOString().replace("T", " ").substring(0, 19);
  console.log(`[${time}] ${msg}`);
}

function fetchEndpoint(path, method = "GET") {
  return new Promise((resolve, reject) => {
    const url = new URL(path, BASE_URL);
    const options = {
      method: method,
      headers: {
        ...(CRON_SECRET ? { Authorization: `Bearer ${CRON_SECRET}` } : {}),
        "User-Agent": "Riftlynx-Daemon/1.0",
      },
      timeout: 120000, // 2-minute timeout for LLM calls
    };

    const req = http.request(url, options, (res) => {
      let body = "";
      res.on("data", (chunk) => (body += chunk));
      res.on("end", () => {
        try {
          const json = JSON.parse(body);
          resolve({ status: res.statusCode, data: json });
        } catch (e) {
          resolve({ status: res.statusCode, text: body.substring(0, 300) });
        }
      });
    });

    req.on("error", (err) => reject(err));
    req.on("timeout", () => {
      req.destroy();
      reject(new Error("Request timed out after 120s"));
    });

    req.end();
  });
}

async function waitForServerReady() {
  log("⏳ Waiting for Riftlynx web server to become ready on " + BASE_URL + "...");
  while (true) {
    try {
      const res = await fetchEndpoint("/");
      if (res.status === 200 || res.status === 304) {
        log("✅ Riftlynx web server is UP and responding.");
        return;
      }
    } catch (e) {
      // Server not ready yet
    }
    await new Promise((r) => setTimeout(r, 3000));
  }
}

async function runIngest() {
  log("⚡ [Cycle 1] Starting Live Ingestion...");

  // Ingest Crypto
  try {
    const cryptoRes = await fetchEndpoint("/api/ingest/crypto");
    const cData = cryptoRes.data;
    if (cData && cData.ok) {
      const me = cData.results?.market_events;
      const news = cData.results?.crypto_news;
      log(`   ₿ Crypto: ${me?.events_detected ?? 0} market events (${me?.inserted ?? 0} new), ${news?.articles_fetched ?? 0} media articles (${news?.inserted ?? 0} new)`);
    } else {
      log(`   ⚠️ Crypto Ingest Warning: ${JSON.stringify(cData)}`);
    }
  } catch (err) {
    log(`   ❌ Crypto Ingest Error: ${err.message}`);
  }

  // Ingest Commodities
  try {
    const eiaRes = await fetchEndpoint("/api/ingest/eia");
    const eData = eiaRes.data;
    if (eData && eData.ok) {
      const oil = eData.results?.crude_oil;
      const news = eData.results?.commodity_news;
      log(`   🛢️ Commodities: Oil/Gas updated (${oil?.inserted ?? 0} new), ${news?.articles_fetched ?? 0} commodity articles (${news?.inserted ?? 0} new)`);
    } else {
      log(`   ⚠️ Commodities Ingest Warning: ${JSON.stringify(eData)}`);
    }
  } catch (err) {
    log(`   ❌ Commodities Ingest Error: ${err.message}`);
  }

  // Ingest Metals
  try {
    const metalsRes = await fetchEndpoint("/api/ingest/metals");
    const mData = metalsRes.data;
    if (mData && mData.ok) {
      const mp = mData.results?.metal_prices;
      const news = mData.results?.metals_news;
      log(`   🥇 Metals: Gold $${mp?.gold_usd?.toFixed(0) ?? "?"} | Silver $${mp?.silver_usd?.toFixed(0) ?? "?"}, ${news?.articles_fetched ?? 0} articles (${news?.inserted ?? 0} new)`);
    } else {
      log(`   ⚠️ Metals Ingest Warning: ${JSON.stringify(mData)}`);
    }
  } catch (err) {
    log(`   ❌ Metals Ingest Error: ${err.message}`);
  }

  // Ingest Equities
  try {
    const equitiesRes = await fetchEndpoint("/api/ingest/equities");
    const eqData = equitiesRes.data;
    if (eqData && eqData.ok) {
      const quotes = eqData.results?.market_quotes;
      const news = eqData.results?.news;
      log(`   📈 Equities: ${quotes?.instruments_fetched ?? 0} instruments fetched (${quotes?.inserted ?? 0} events new), ${news?.articles_fetched ?? 0} news articles (${news?.inserted ?? 0} new)`);
    } else {
      log(`   ⚠️ Equities Ingest Warning: ${JSON.stringify(eqData)}`);
    }
  } catch (err) {
    log(`   ❌ Equities Ingest Error: ${err.message}`);
  }

  // Ingest Top Gainers (NSE Live & Google News)
  try {
    const tgRes = await fetchEndpoint("/api/ingest/top-gainers");
    const tgData = tgRes.data;
    if (tgData && tgData.ok) {
      log(`   🚀 Top Gainers: ${tgData.gainers_processed ?? 0} gainers processed, ${tgData.news_fetched ?? 0} Google News articles fetched (${tgData.inserted ?? 0} total events inserted)`);
    } else {
      log(`   ⚠️ Top Gainers Ingest Warning: ${JSON.stringify(tgData)}`);
    }
  } catch (err) {
    log(`   ❌ Top Gainers Ingest Error: ${err.message}`);
  }

  // Ingest Global Macro Data (FRED + macro news RSS)
  try {
    const macroRes = await fetchEndpoint("/api/ingest/macro");
    const macroData = macroRes.data;
    if (macroData && macroData.ok) {
      const fred = macroData.results?.fred_macro;
      const news = macroData.results?.macro_news;
      log(`   🌍 Macro: ${fred?.series_fetched ?? 0} FRED series (${fred?.inserted ?? 0} new), ${news?.articles_fetched ?? 0} global news articles (${news?.inserted ?? 0} new)`);
    } else {
      log(`   ⚠️ Macro Ingest Warning: ${JSON.stringify(macroData)}`);
    }
  } catch (err) {
    log(`   ❌ Macro Ingest Error: ${err.message}`);
  }

  // Ingest India Macro Data (FRED India + India economy news RSS)
  try {
    const indiaRes = await fetchEndpoint("/api/ingest/india-macro");
    const indiaData = indiaRes.data;
    if (indiaData && indiaData.ok) {
      const fred = indiaData.results?.india_fred;
      const news = indiaData.results?.india_news;
      log(`   🇮🇳 India Macro: ${fred?.series_fetched ?? 0} FRED India series (${fred?.inserted ?? 0} new), ${news?.articles_fetched ?? 0} India economy articles (${news?.inserted ?? 0} new)`);
    } else {
      log(`   ⚠️ India Macro Ingest Warning: ${JSON.stringify(indiaData)}`);
    }
  } catch (err) {
    log(`   ❌ India Macro Ingest Error: ${err.message}`);
  }
}

async function runEnrichment() {
  log("🧠 [Cycle 2] Starting AI Enrichment & Embedding...");

  // Enrich events
  try {
    const enrichRes = await fetchEndpoint("/api/enrich");
    const eData = enrichRes.data;
    if (eData && eData.ok) {
      log(`   Enrichment: ${eData.enriched ?? 0} events analyzed by DeepSeek (${eData.errors ?? 0} errors)`);
    } else {
      log(`   Enrichment: ${eData?.message || JSON.stringify(eData)}`);
    }
  } catch (err) {
    log(`   ❌ Enrichment Error: ${err.message}`);
  }

  // Embed memory
  try {
    const embedRes = await fetchEndpoint("/api/embed");
    const emData = embedRes.data;
    if (emData && emData.ok) {
      log(`   🧬 Vector Memory: ${emData.embedded ?? 0} events embedded`);
    }
  } catch (err) {
    log(`   ❌ Embedding Error: ${err.message}`);
  }
}

async function runConnect() {
  log("✨ [Cycle 3] Running Market Connector & Signals Engine...");

  try {
    const connRes = await fetchEndpoint("/api/connect");
    const cData = connRes.data;
    if (cData && cData.ok) {
      log(`   Radar: Evaluated ${cData.evaluated_pairs ?? 0} pairs → Saved ${cData.new_connections_saved ?? 0} new high-confidence signals`);
      if (cData.connections && cData.connections.length > 0) {
        for (const conn of cData.connections) {
          log(`   🔥 Signal (${conn.confidence}%): ${conn.mechanism} [${(conn.instruments || []).join(", ")}]`);
        }
      }
    } else {
      log(`   Radar: ${cData?.message || JSON.stringify(cData)}`);
    }
  } catch (err) {
    log(`   ❌ Connector Error: ${err.message}`);
  }
}

async function runDailyBrief() {
  log("🌅 [Cycle 4] Generating Morning Market Brief...");

  try {
    const briefRes = await fetchEndpoint("/api/daily-brief", "POST");
    const bData = briefRes.data;
    if (bData && bData.brief) {
      log(`   ✅ Daily Brief Generated Successfully`);
    } else {
      log(`   Daily Brief: ${bData?.message || JSON.stringify(bData)}`);
    }
  } catch (err) {
    log(`   ❌ Daily Brief Error: ${err.message}`);
  }
}

async function runInsights() {
  log("💡 [Cycle 5] Generating Proactive AI Insights...");

  try {
    const insightsRes = await fetchEndpoint("/api/insights", "POST");
    const iData = insightsRes.data;
    if (iData && iData.insight) {
      log(`   ✅ New Insight: ${iData.insight}`);
    } else {
      log(`   Insights: ${iData?.message || JSON.stringify(iData)}`);
    }
  } catch (err) {
    log(`   ❌ Insights Error: ${err.message}`);
  }
}

async function runNarratives() {
  log("🧵 [Cycle 6] Detecting Evolving Narratives...");

  try {
    const narrativesRes = await fetchEndpoint("/api/narratives/detect");
    const nData = narrativesRes.data;
    if (nData && nData.ok) {
      log(`   ✅ Narratives: Detected ${nData.narratives_detected ?? 0}, Saved/Updated ${nData.narratives_saved ?? 0}`);
    } else {
      log(`   Narratives: ${nData?.message || JSON.stringify(nData)}`);
    }
  } catch (err) {
    log(`   ❌ Narratives Error: ${err.message}`);
  }
}

function scheduleDeltaPoll(path) {
  if (!process.env.CRON_SECRET) {
    log(path + " disabled: missing worker CRON_SECRET");
    return;
  }
  let running = false;
  async function poll() {
    if (running) return;
    running = true;
    try {
      const { status, data } = await fetchEndpoint(path, "POST");
      if (path === "/api/ingest/volume-scanner") {
        log(`Volume scan HTTP ${status}: ${JSON.stringify(data)}`);
        return;
      }
      log(data?.ok ? `Delta: ${data.monitored} crypto, promoted ${data.promoted.join(",")}, ${data.results.length} series, history ${JSON.stringify(data.history)}`
        : `Delta candles warning HTTP ${status}: ${JSON.stringify(data)}`);
    } catch (err) {
      log(path + " failed: " + err.message);
    } finally {
      running = false;
    }
  }
  poll();
  setInterval(poll, INGEST_INTERVAL_MS);
}

async function main() {
  log("🚀 Riftlynx Autonomous 24/7 Engine Started");
  log(`   Target Server: ${BASE_URL}`);
  log(`   Ingestion Interval: every ${INGEST_INTERVAL_MS / 60000} min`);
  log(`   Enrichment Interval: every ${ENRICH_INTERVAL_MS / 60000} min`);
  log(`   Connection Interval: every ${CONNECT_INTERVAL_MS / 60000} min`);

  await waitForServerReady();
  if (process.env.DELTA_CANDLES_ENABLED === "true") scheduleDeltaPoll("/api/ingest/delta-candles");
  if (process.env.DELTA_VOLUME_SCANNER_ENABLED === "true") scheduleDeltaPoll("/api/ingest/volume-scanner");

  // Initial immediate run on boot
  log("▶️ Running initial startup cycle...");
  await runIngest();
  await runEnrichment();
  await runConnect();
  await runDailyBrief();
  await runInsights();
  await runNarratives();

  // Schedule recurring loops
  setInterval(async () => {
    try {
      await runIngest();
      await runEnrichment();
    } catch (e) {
      log("Error in Ingest/Enrich loop: " + e.message);
    }
  }, INGEST_INTERVAL_MS);

  setInterval(async () => {
    try {
      await runConnect();
      await runDailyBrief();
      await runInsights();
      await runNarratives();
    } catch (e) {
      log("Error in Connect loop: " + e.message);
    }
  }, CONNECT_INTERVAL_MS);

  log("🟢 24/7 Continuous Loop Active and Monitoring.");
}

main().catch((err) => {
  console.error("Fatal runner error:", err);
  process.exit(1);
});
