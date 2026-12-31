export const brand = {
  name: "Riftowl",
  title: "Riftowl · Quant Intelligence",
  description:
    "Research crypto and commodity markets with price charts, order flow, funding, news and cross-market comparisons. Live trading is disabled.",
  background: "#090e16",
} as const;

// Use only a configured public origin. No guessed domain or private URL parameters.
export function openRouterAttribution(): Record<string, string> {
  const headers: Record<string, string> = { "X-Title": brand.name };
  const url = process.env.RIFTOWL_SITE_URL;
  if (url && URL.canParse(url)) {
    const site = new URL(url);
    if (site.protocol === "https:" && !site.username && !site.password) {
      headers["HTTP-Referer"] = site.origin;
    }
  }
  return headers;
}
