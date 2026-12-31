import { deltaDetail } from "@/lib/delta";
import { readFlow } from "@/lib/market-flow";
import { researchSymbols } from "@/lib/research";

export async function GET(request: Request) {
  const symbol = new URL(request.url).searchParams.get("symbol");
  if (!symbol || !researchSymbols.includes(symbol)) {
    return Response.json({ error: "Unknown research contract" }, { status: 400 });
  }
  const snapshot = await readFlow(symbol, deltaDetail);
  return Response.json(snapshot, { headers: { "Cache-Control": "no-store" } });
}
