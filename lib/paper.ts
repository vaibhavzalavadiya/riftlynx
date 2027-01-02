export type Prediction = {
  at: number; until: number; side: "Up" | "Down"; reference: number;
  trigger: number; invalidation: number; final?: number;
  path?: Record<number,number>;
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
  const updated = rows.map(p => {
    const path = {...p.path};
    for (let t=p.until-3*900000; t<=Math.min(p.until,now); t+=900000) {
      if (t>p.at && !path[t] && closes[t]>0) path[t]=closes[t];
    }
    if (!Object.keys(path).length) return p;
    return {...p,path,final:p.final ?? path[p.until]};
  });
  if (next && !updated.some(p=>p.until===next.until)) updated.unshift(next);
  return updated.slice(0,250);
}

export function accuracy(rows:Prediction[], now:number) {
  const results = rows.map(p=>outcome(p,now));
  const correct = results.filter(r=>r==="Correct").length;
  const scored = correct + results.filter(r=>r==="Miss").length;
  return {correct, scored, percent:scored ? 100*correct/scored : null};
}

type Fill = {at:number; price:number};
type Journal = {
  state:"Watching"|"Invalidated"|"Expired"|"Incomplete"|"Open"|"Stopped"|"Timed exit";
  entry?:Fill; exit?:Fill; net?:number;
};

// Independent $100 simulations. Charge 5 bp fees and 2 bp slippage on each leg.
export function journal(p:Prediction, now:number):Journal {
  let entry:Fill|undefined;
  const sign=p.side==="Up"?1:-1;
  for (let at=p.until-3*900000; at<=Math.min(now,p.until); at+=900000) {
    const price=p.path?.[at];
    if (!price || at<=p.at) return {state:"Incomplete",entry};
    const invalid=sign*(price-p.invalidation)<0;
    if (!entry) {
      if (invalid) return {state:"Invalidated"};
      if (at<p.until && sign*(price-p.trigger)>0) entry={at,price};
    } else if (invalid || at===p.until) {
      const ratio=price/entry.price;
      return {state:invalid?"Stopped":"Timed exit",entry,exit:{at,price},
        net:100*(sign*(ratio-1)-0.0007*(1+ratio))};
    }
  }
  return entry ? {state:"Open",entry} : {state:now>=p.until?"Expired":"Watching"};
}
