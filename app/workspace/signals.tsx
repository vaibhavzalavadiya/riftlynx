"use client";

import { useState } from "react";
import { X } from "lucide-react";
import { date, Pending, pretty, submit, tone, useResource } from "./common";
import type { SignalItem } from "./types";
import { signed } from "../research/chart";

function RecordOutcome({ signal: s, refresh }: { signal: SignalItem; refresh: () => void }) {
  const current = s.outcomes?.[0];
  const [status, set] = useState("");
  return (
    <form
      className="journal"
      onSubmit={async (e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        const outcome = form.get("outcome");
        set("Saving…");
        try {
          await submit("/api/feedback", {
            connection_id: s.id,
            acted_on: outcome !== "no_action",
            outcome,
            notes: form.get("notes"),
            pnl_percent: form.get("pnl"),
          });
          set("Saved");
          refresh();
        } catch {
          set("Save failed. Try again.");
        }
      }}
      onChange={() => set("")}
    >
      <label>
        Outcome
        <select name="outcome" defaultValue={current?.outcome ?? "pending"}>
          {["pending", "win", "loss", "neutral", "no_action"].map((o) => (
            <option key={o} value={o}>
              {pretty(o)}
            </option>
          ))}
        </select>
      </label>
      <label>
        P&amp;L (%)
        <input name="pnl" type="number" step="any" defaultValue={current?.pnl_percent ?? ""} />
      </label>
      <label>
        Journal notes
        <input name="notes" defaultValue={current?.notes ?? ""} />
      </label>
      <button className="primary" disabled={status === "Saving…"}>
        Save outcome
      </button>
      <small role="status">{status}</small>
    </form>
  );
}

export function Signals({ view }: { view: string }) {
  const watch = view === "watchlist";
  const { data, ...loading } = useResource<{ signals: SignalItem[]; canEdit: boolean }>(
    "/api/signals?limit=50" + (view === "signals" ? "&min_confidence=70" : "&journal=1"),
  );
  const list = useResource<{ watchlist: { ticker: string; name: string }[] }>(
    watch ? "/api/watchlist" : null,
  );
  const [ticker, select] = useState("");
  const [query, search] = useState("");
  const [input, edit] = useState("");
  const [status, set] = useState("");
  const saved = list.data?.watchlist.map((w) => w.ticker) ?? [];
  async function update(symbol: string, remove = false) {
    if (!symbol || status === "Saving…") return;
    set("Saving…");
    try {
      if (remove) await submit("/api/watchlist?ticker=" + encodeURIComponent(symbol), {}, "DELETE");
      else await submit("/api/watchlist", { ticker: symbol });
      if (!remove) edit("");
      if (ticker === symbol && remove) select("");
      list.reload();
      set("");
    } catch {
      set("Update failed. Try again.");
    }
  }
  const rows = data?.signals.filter((s) => {
    const tickers = s.instruments_affected ?? [];
    if (watch && !tickers.some((t) => (ticker ? [ticker] : saved).includes(t.toUpperCase()))) return false;
    return [s.mechanism, tickers, s.event_a?.headline, s.event_b?.headline, s.outcomes?.[0]?.outcome]
      .join(" ")
      .toLowerCase()
      .includes(query.trim().toLowerCase());
  });
  return (
    <>
      {watch && (
        <section className="panel detail">
          <div className="between wrap">
            <h2>Tracked tickers</h2>
            <form
              className="inline"
              onSubmit={(e) => {
                e.preventDefault();
                void update(input.trim());
              }}
            >
              <input
                aria-label="Ticker"
                placeholder="Ticker, e.g. BTC"
                maxLength={30}
                value={input}
                onChange={(e) => edit(e.target.value.toUpperCase())}
              />
              <button
                className="primary"
                disabled={!list.data || !input.trim() || saved.includes(input.trim()) || status === "Saving…"}
              >
                Add
              </button>
            </form>
          </div>
          {status && <p role="status">{status}</p>}
          {!list.data ? (
            <Pending {...list} />
          ) : !saved.length ? (
            <p>Add a ticker to filter your signals.</p>
          ) : (
            <div className="filters">
              <button aria-pressed={!ticker} onClick={() => select("")}>
                All
              </button>
              {saved.map((t) => (
                <div className="inline pair" key={t}>
                  <button aria-pressed={ticker === t} onClick={() => select(t)}>
                    {t}
                  </button>
                  <button aria-label={"Remove " + t} onClick={() => update(t, true)}>
                    <X size={14} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
      <div className="between wrap">
        <p className="muted">
          {view === "signals"
            ? "Confidence score ≥ 70 · Research only"
            : "Latest 50 connections · Manual outcome journal"}
        </p>
        <input
          aria-label="Filter connections"
          type="search"
          placeholder={data?.canEdit ? "Ticker, headline or outcome" : "Ticker or headline"}
          value={query}
          onChange={(e) => search(e.target.value)}
        />
      </div>
      {!rows ? (
        <Pending {...loading} />
      ) : !rows.length ? (
        <div className="empty">No matching signals</div>
      ) : (
        rows.map((s) => {
          const outcome = s.outcomes?.[0];
          return (
            <article className="panel detail" key={s.id}>
              <div className="byline">
                <span>Score {s.confidence}</span>
                {s.instruments_affected?.join(" · ")}
                <time>{date(s.created_at)}</time>
              </div>
              <h3>{s.mechanism}</h3>
              <div className="two">
                {[s.event_a, s.event_b].map(
                  (e, i) =>
                    e && (
                      <div className="sub" key={i}>
                        <small>
                          {pretty(e.source)} · {date(e.published_at)}
                        </small>
                        <p>{e.headline}</p>
                      </div>
                    ),
                )}
              </div>
              <details>
                <summary>
                  {data?.canEdit ? "Analysis & journal" : "Analysis"}{" "}
                  {outcome && (
                    <b className={tone(outcome.pnl_percent)}>
                      {" "}
                      · {pretty(outcome.outcome)} {signed(outcome.pnl_percent, "%")}
                    </b>
                  )}
                </summary>
                <p className="answer">{s.deep_writeup || "No detailed analysis yet."}</p>
                {data?.canEdit && <RecordOutcome signal={s} refresh={loading.reload} />}
              </details>
            </article>
          );
        })
      )}
    </>
  );
}
