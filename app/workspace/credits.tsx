"use client";

import { Pending, useResource } from "./common";

type Costs = {
  at: number;
  remaining: number | null;
  daily: number | null;
  monthly: number | null;
  total: number | null;
};

export function Credits() {
  const { data, ...status } = useResource<Costs>("/api/research/costs", 300000);
  if (!data || status.failed) return <Pending {...status} />;

  const figures = [
    ["Account balance", data.remaining, 4],
    ["Spent today", data.daily, 5],
    ["Spent this month", data.monthly, 5],
    ["Key lifetime spend", data.total, 4],
  ] as const;

  return (
    <>
      <div className="between wrap">
        <h2>OpenRouter · USD</h2>
        <button className="action" onClick={status.reload}>Refresh usage</button>
      </div>
      <div className="four">
        {figures.map(([label, amount, decimals]) => (
          <div key={label} className="panel detail stat">
            <small>{label}</small>
            <b>{amount === null ? "—" : "$" + amount.toFixed(decimals)}</b>
          </div>
        ))}
      </div>
      <p className="muted">
        Updated {new Date(data.at).toUTCString()} · The balance covers your entire account.
        Spend includes all apps using this API key.
      </p>
    </>
  );
}
