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
        if (!response.ok || !result || result.ok === false || sources.length) failed.push(job);
      } catch {
        failed.push(job);
      }
    }
    if (failed.length) throw new Error("Check collection for " + failed.join(", "));
  },
};
