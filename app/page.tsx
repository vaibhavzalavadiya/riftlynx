import { deltaDetail, fetchBars, indiaStreamEnabled } from "@/lib/delta";
import { researchMarkets, researchSymbols } from "@/lib/research";
import { readFlow } from "@/lib/market-flow";
import Terminal from "./research/terminal";

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<{ interval?: string; asset?: string }>;
}) {
  const { interval, asset } = await searchParams;
  const resolution = interval === "1h" || interval === "4h" ? interval : "15m";
  const symbol = researchSymbols.find((s) => s === asset + "USD") ?? researchSymbols[0];
  const spot = process.env.NODE_ENV === "development" || process.env.RIFTLYNX_KRAKEN_ENABLED === "true";
  const [snapshot, flow] = await Promise.all([
    researchMarkets(fetchBars, fetch, undefined, resolution, spot),
    readFlow(symbol, deltaDetail),
  ]);
  return <Terminal snapshot={snapshot} flow={flow} stream={indiaStreamEnabled} />;
}
