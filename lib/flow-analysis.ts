import type { FlowView } from "./market-flow";

type Reading = { title: string; evidence: string; alternative: string; check: string };

export function fresh(row: { at: number } | null, now: number, seconds: number) {
  return !!row && row.at <= now + 5000 && now - row.at <= seconds * 1000;
}

// Explicit research heuristics, independent of price forecasts and the 6x scanner.
function pressure(view: FlowView, issues: string[]): Reading {
  const { tape, depth, now } = view;
  if (!fresh(tape, now, 30)) issues.push("Recent trades are unavailable or older than 30s.");
  if (!fresh(depth, now, 20)) issues.push("Depth is missing or older than 20s.");
  if (depth && (depth.depth < 5 || depth.spreadBp > 20)) issues.push("The book is shallow or the spread exceeds 20 bp.");
  if (tape && (tape.count < 10 || tape.at - tape.first < 2000 || tape.at - tape.first > 120000))
    issues.push("Need at least 10 prints spanning 2–120 seconds.");
  if (tape && depth && Math.abs(tape.at - depth.at) > 15000)
    issues.push("The book and latest trade are over 15s apart.");
  if (view.recentReject) issues.push("The past minute contained unusable messages.");
  if (!tape || !depth || tape.moveBp === null || issues.length) return {
    title: "Insufficient comparable data",
    evidence: issues.join(" "),
    alternative: "Patchy prints or delayed quotes can look like a liquidity change.",
    check: "Wait for fresh trades and two-sided depth before comparing pressure.",
  };
  const buy = tape.imbalance > 0;
  const side = buy ? "buy" : "sell";
  const resting = buy ? "asks" : "bids";
  const share = 100 * Math.max(tape.buys, tape.sells) / (tape.buys + tape.sells);
  const impact = (buy ? 1 : -1) * tape.moveBp;
  const tolerance = Math.max(1, depth.spreadBp);
  const heavy = depth.imbalance > 0 ? "bid" : "ask";
  const book = Math.abs(depth.imbalance) < 0.2 ? "Depth is fairly balanced." :
    `The ${heavy} side currently shows more size.`;
  const evidence = `${share.toFixed(1)}% of contracts were ${side}-initiated. The sampled price moved ${tape.moveBp.toFixed(2)} bp. ${book}`;
  if (tape.largest / (tape.buys + tape.sells) >= 0.6) return {
    title: "One print dominates",
    evidence: "A single execution accounts for at least 60% of sampled volume. " + book,
    alternative: "One block or hedge could skew the whole sample.",
    check: "Check whether the imbalance persists after that print leaves the window.",
  };
  if (Math.abs(tape.imbalance) < 0.2) return {
    title: "Two-sided trading",
    evidence: `Buyers initiated ${(100 * tape.buys / (tape.buys + tape.sells)).toFixed(1)}% of volume. ${book}`,
    alternative: "Similar taker volumes can still move price if liquidity retreats on one side.",
    check: "Check whether the spread widens or one side loses depth before the next move.",
  };
  const liquidity = view.liquidity;
  if (liquidity && liquidity.spreadBp > 0 && (buy ? liquidity.askPct : liquidity.bidPct) <= -30) {
    const loss = Math.abs(buy ? liquidity.askPct : liquidity.bidPct);
    return {
      title: "Thinner opposing liquidity",
      evidence: evidence + ` Displayed size at the ${resting} fell ${loss.toFixed(1)}% in ${liquidity.seconds}s while the spread widened.`,
      alternative: "A thinner book can magnify an ordinary trade. Cancellations, fills and shifts in the quoted price range can all change visible depth.",
      check: "If depth recovers and the spread narrows, check whether the price move holds.",
    };
  }
  if (Math.abs(impact) <= tolerance) return {
    title: "Possible absorption",
    evidence,
    alternative: `Resting ${resting} may be absorbing ${side} pressure. Ordinary spread noise can produce the same pattern.`,
    check: `Look for repeated refills at the ${resting}. Price moving through those levels would weaken the absorption hypothesis.`,
  };
  if (impact < 0) return {
    title: "Price and flow disagree",
    evidence,
    alternative: "Quotes may have shifted before the larger trades, or another venue may have led.",
    check: "Compare synchronized quotes across venues. A matching price and flow move would end this divergence.",
  };
  return {
    title: "Price followed taker flow",
    evidence,
    alternative: `A withdrawal of ${resting} could amplify the move without a lasting change in demand.`,
    check: `If ${resting} refill and price retraces while ${side} pressure persists, the move may be temporary.`,
  };
}

export function analyzeFlow(view: FlowView) {
  const { now, position, trend, funding } = view;
  const issues: string[] = [];
  const reading = pressure(view, issues);
  const tickerReady = fresh(position, now, 30);
  const fundingReady = fresh(funding, now, 120);
  const premium = tickerReady && position?.index ? (position.mark / position.index - 1) * 10000 : null;
  let reference: string | null = null;
  if (tickerReady && trend && trend.indexBp !== null && Math.max(Math.abs(trend.markBp), Math.abs(trend.indexBp)) >= 1) {
    const difference = trend.markBp - trend.indexBp;
    const observation = `The mark moved ${trend.markBp.toFixed(2)} bp and Delta’s underlying index moved ${trend.indexBp.toFixed(2)} bp in ${trend.seconds}s.`;
    reference = observation + (Math.abs(difference) < 1
      ? " A broad repricing could explain the move. Check whether the next spot close agrees."
      : ` The mark ${difference > 0 ? "outpaced" : "lagged"} the index. If this gap closes while the index stays steady, a temporary perpetual premium or discount is more plausible.`);
  }
  let positioning = "Waiting for two fresh open-interest observations at least 10s apart.";
  if (!tickerReady) positioning = "Open interest is unavailable or stale. Position changes are unknown.";
  else if (trend) {
    const direction = trend.markBp > 0 ? "rose" : "fell";
    const amount = Math.abs(trend.contracts).toLocaleString("en-US");
    const period = `Over ${trend.seconds}s`;
    if (trend.contracts === 0) {
      positioning = `${period}, contract count held steady. A change in USD exposure alone could reflect repricing.`;
    } else if (Math.abs(trend.markBp) < 1) {
      positioning = `${period}, OI ${trend.contracts > 0 ? "added" : "shed"} ${amount} contracts while the mark moved less than 1 bp. Direction is unresolved.`;
    } else if (trend.contracts < 0) {
      const closing = trend.markBp > 0 ? "Short covering" : "Long unwinding";
      positioning = `${period}, the mark ${direction} and OI fell by ${amount} contracts. ${closing} is plausible, but paired closures can look similar.`;
    } else {
      positioning = `${period}, the mark ${direction} as OI grew by ${amount} contracts. New exposure may include hedges. Each contract has both a long and a short.`;
    }
  }
  let carry = "No fresh funding quote. Carry is unknown.";
  if (funding && fundingReady) {
    carry = funding.percent === 0 ? "Funding is flat." :
      funding.percent > 0 ? "Positive funding puts the cost on longs." : "Negative funding puts the cost on shorts.";
    if (premium !== null && position && Math.abs(position.at - funding.at) <= 30000 &&
        Math.abs(premium) >= 1 && premium * funding.percent < 0) {
      carry += " The mark–index gap has the opposite sign. Funding averages earlier conditions and can lag.";
    }
  }
  return { reading, positioning, reference, carry, premium, tickerReady, fundingReady, limited: issues.length > 0 };
}
