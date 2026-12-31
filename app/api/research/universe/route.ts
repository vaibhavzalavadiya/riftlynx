import { deltaPublic, rankCrypto, type Ticker } from "@/lib/delta";

// The ranking is a public-data preview, independent of private worker checkpoints.
export async function GET() {
  try {
    const tickers = await deltaPublic<Ticker>("/v2/tickers", { contract_types: "perpetual_futures" });
    const now = Math.floor(Date.now() / 1000);
    const markets = rankCrypto(tickers, [], now).sort(
      (a, b) => (b.turnover_usd ?? 0) - (a.turnover_usd ?? 0),
    );
    if (!markets.length) throw new Error("No operational symbols");
    return Response.json({ markets, asOf: now }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "Crypto market data unavailable" }, { status: 502 });
  }
}
