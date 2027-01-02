import { deltaDetail, fetchBars } from "./delta";
import { readFlow } from "./market-flow";
import { intervals, trend, type Interval, type SymbolKey } from "./market-intelligence";

export async function measurements(symbol: SymbolKey, start: number, history = false) {
  const now = Math.floor(start / 1000);
  const closes: Record<number, number> = {};
  const [market, trends] = await Promise.all([
    readFlow(symbol, deltaDetail),
    Promise.all((Object.keys(intervals) as Interval[]).map(async resolution => {
      const step = intervals[resolution];
      const count = history && resolution === "15m" ? 100 : 5;
      const bars = await fetchBars({symbol,resolution}, Math.floor(now/step)*step-count*step, now, now, fetch).catch(()=>null);
      if (resolution === "15m" && bars) {
        for (const [open,b] of bars) if (b.is_closed && b.volume > 0) closes[(open+step)*1000] = b.close;
      }
      return bars && trend(bars,resolution,now);
    })),
  ]);
  return { market, trends, closes };
}
