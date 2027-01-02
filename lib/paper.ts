export type Prediction = {
  at: number; until: number; side: "Up" | "Down"; reference: number;
  trigger: number; invalidation: number; final?: number;
};

export function propose(at: number, reference: number, scenario: {
  side:string; upper:number; lower:number; until:number; reason:string
} | null, count: number) {
  if (!scenario || !(reference > 0) || scenario.until !== Math.floor(at/900000)*900000+3600000)
    return {reason:"Waiting for current quotes and three complete candle series.", prediction:null};
  if (count < 5) return {reason:"Waiting for at least five recent taker trades.", prediction:null};
  const {side, upper, lower, until, reason} = scenario;
  if (side !== "Upside lean" && side !== "Downside lean") return {reason, prediction:null};
  if (reference >= upper || reference <= lower)
    return {reason:"Price has already left the range. Wait for a new closed candle.",prediction:null};
  const up = side === "Upside lean";
  const prediction: Prediction = {at, until, reference, side:up?"Up":"Down",
    trigger:up?upper:lower, invalidation:up?lower:upper};
  return {reason,prediction};
}

export function outcome(p: Prediction, now: number) {
  if (now < p.until) return "Pending";
  if (!p.final) return "No close";
  if (p.final === p.reference) return "Flat";
  return (p.final > p.reference) === (p.side === "Up") ? "Correct" : "Miss";
}

export function track(rows: Prediction[], next: Prediction|null, closes: Record<number,number>, now:number) {
  const updated = rows.map(p => !p.final && now >= p.until && closes[p.until] > 0
    ? {...p,final:closes[p.until]} : p);
  if (next && !updated.some(p=>p.until===next.until)) updated.unshift(next);
  return updated.slice(0,250);
}
