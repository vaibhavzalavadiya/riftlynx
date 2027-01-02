// The clock Worker is private. It has one service binding and no database or AI credentials.
export function jobsFor(time, research) {
  const minute = new Date(time).getUTCMinutes();
  const jobs = ["crypto"];
  if (minute % 15 === 0) jobs.push("metals", "equities");
  if (minute % 30 === 5) jobs.push("macro", "india-macro");
  if (minute === 10) jobs.push("eia");
  if (minute % 15 === 10) jobs.push("top-gainers");
  if (research) jobs.push("delta-candles", "volume-scanner");
  return jobs;
}

export default {
  async scheduled(event, env) {
    if (!env.CRON_SECRET) throw new Error("Missing scheduler secret");
    const jobs = jobsFor(event.scheduledTime, env.RESEARCH_TABLES_READY === "true");
    const failed = [];
    for (const job of jobs) {
      try {
        const method = ["delta-candles", "volume-scanner"].includes(job) ? "POST" : "GET";
        const response = await env.RIFTLYNX.fetch(
          "https://riftlynx.vaibhavzalavadiya3.workers.dev/api/ingest/" + job,
          { method, redirect: "manual", headers: { Authorization: "Bearer " + env.CRON_SECRET } },
        );
        const result = await response.json().catch(() => null);
        const sources = Object.entries(result?.results ?? {}).filter(([,v]) => v?.error).map(([k]) => k);
        console.log({ job, status: response.status, ok: result?.ok, sourcesWithErrors: sources });
        // Keep real gaps visible without treating a successful partial sync as an outage.
        const partial = job === "delta-candles" && result?.monitored > 0 && result?.results?.length > 0 &&
          result.errors?.length === 0 && result.history?.errors?.length === 0 &&
          result.warnings?.length === 0 && result.unavailable?.length === 0 &&
          result.results.every(row => row.written > 0 && row.forming) &&
          result.results.some(row => row.gaps > 0);
        if (partial) console.warn("Missing candle intervals", result.results.filter(row => row.gaps > 0)
          .map(row => [row.symbol, row.resolution, row.gaps]));
        if (!response.ok || !result || (result.ok === false && !partial) || sources.length) failed.push(job);
      } catch {
        failed.push(job);
      }
    }
    if (failed.length) throw new Error("Check collection for " + failed.join(", "));
  },
};
