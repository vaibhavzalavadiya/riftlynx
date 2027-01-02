import { allowOwner, unauthorized } from "@/lib/access";

export async function GET(request: Request) {
  if (!allowOwner(request)) return unauthorized();
  const key = process.env.OPENROUTER_API_KEY?.trim();
  const headers = {"Cache-Control":"private, no-store"};
  async function read(path: "key" | "credits") {
    if (!key) return null;
    try {
      const response = await fetch("https://openrouter.ai/api/v1/"+path, {
        headers:{Authorization:"Bearer "+key, Accept:"application/json"}, redirect:"manual",
        cache:"no-store", signal:AbortSignal.timeout(6000)
      });
      return response.ok ? (await response.json()).data : null;
    } catch { return null; }
  }
  const [usage, credits] = await Promise.all([read("key"), read("credits")]);
  const amount = (v:unknown) => typeof v==="number" && Number.isFinite(v) ? v : null;
  const paid = amount(credits?.total_credits), used = amount(credits?.total_usage);
  return Response.json({
    at:Date.now(), daily:amount(usage?.usage_daily), monthly:amount(usage?.usage_monthly),
    total:amount(usage?.usage), remaining:paid!==null && used!==null ? paid-used : null
  }, {headers, status:usage || credits ? 200 : 503});
}
