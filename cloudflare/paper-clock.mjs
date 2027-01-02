export default {
  async scheduled(event, env) {
    if (!env.CRON_SECRET) throw new Error("Missing scheduler credential");
    const attempts = await Promise.allSettled(["BTCUSD","XAUTUSD","OILUSD"].map(async symbol=>{
      const response = await env.RIFTLYNX.fetch(
        "https://riftlynx.vaibhavzalavadiya3.workers.dev/api/research/setups?symbol="+symbol,
        {method:"POST",redirect:"manual",headers:{Authorization:"Bearer "+env.CRON_SECRET}});
      const body = await response.json();
      if (!response.ok || !Number.isInteger(body.saved)) throw new Error(symbol);
      console.log(symbol,body.saved,body.reason);
    }));
    if (attempts.some(a=>a.status==="rejected")) throw new Error("Paper collection incomplete");
  }
};
