export const brand = {
  name: "Riftlynx",
  title: "Riftlynx · Quant Intelligence",
  description:
    "Research crypto and commodity markets with price charts, order flow, funding, news and cross-market comparisons. Live trading is disabled.",
  background: "#090e16",
} as const;

// Use only a configured public origin. No guessed domain or private URL parameters.
export function openRouterAttribution(): Record<string, string> {
  const headers: Record<string, string> = { "X-Title": brand.name };
  const url = process.env.RIFTLYNX_SITE_URL;
  if (!url) return headers;
  try {
    const site = new URL(url);
    if (site.protocol === "https:" && !site.username && !site.password) {
      headers["HTTP-Referer"] = site.origin;
    }
  } catch {
    // An invalid optional attribution URL must not block analysis.
  }
  return headers;
}
