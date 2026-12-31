"use client";

import { ArrowRight, ArrowUpRight, BellRing, Newspaper, Send, Sparkles } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { compact, date, type Navigate, Pending, pretty, submit, tone, useResource } from "./common";
import type { GainerStock, Narrative, RawEvent } from "./types";
import { brand } from "@/lib/brand";
import { signed } from "../research/chart";

const sectors: Record<string, string> = {
  All: "",
  Crypto: "crypto",
  Metals: "gold,silver,precious_metals",
  Commodities: "crude_oil,natural_gas,commodities",
  Equities: "equities,equities_india",
  "Macro & FX": "macro,forex,global_indices,economic_calendar",
  "India economy": "india_macro",
};
const news = (e: RawEvent) =>
  ["rss", "newsapi"].includes(e.source) || (e.source === "upstox" && e.meta?.event_type === "news");
const external = (url?: string | null) => (url && /^https?:\/\//i.test(url) ? url : undefined);
const copy = (s?: string | null) =>
  s
    ?.replace(/&#39;|&apos;/g, "’")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/<[^>]*>/g, "") ?? "";

function Article({ event: e, short }: { event: RawEvent; short: boolean }) {
  const enriched = e.enriched_events?.[0];
  const [answer, set] = useState("");
  const [loading, wait] = useState(false);
  const [failed, fail] = useState(false);
  async function explain() {
    wait(true);
    fail(false);
    try {
      const result = await submit("/api/explain", {
        event_id: e.id,
        headline: e.headline,
        summary: enriched?.summary,
        tickers: enriched?.tickers,
        sector: enriched?.sector,
      });
      set(result.explanation);
    } catch {
      fail(true);
    } finally {
      wait(false);
    }
  }
  const source = String(e.meta?.feed_name || e.meta?.instrument_name || e.source);
  return (
    <article className="entry">
      <div className="byline">
        <span>{pretty(source)}</span>
        {pretty(e.category)}
        <time>{date(e.published_at)}</time>
      </div>
      <h3>{copy(e.headline).replace(/^[📊📈📉🔴🟢⚠️🚨]+\s*/u, "")}</h3>
      {!short && (
        <>
          {e.body && <p className="excerpt">{copy(e.body)}</p>}
          {enriched?.summary && <p>{copy(enriched.summary)}</p>}
          <div className="inline wrap">
            {enriched && (
              <small className={tone(enriched.sentiment_score)}>
                {enriched.sentiment_score > 0
                  ? "Positive"
                  : enriched.sentiment_score < 0
                    ? "Negative"
                    : "Neutral"}
              </small>
            )}
            {enriched?.tickers?.slice(0, 5).map((t) => (
              <span className="tag" key={t}>
                {t}
              </span>
            ))}
          </div>
        </>
      )}
      {answer && <p className="answer">{answer}</p>}
      <div className="inline actions">
        {external(e.url) && (
          <a className="text-link" href={external(e.url)} target="_blank" rel="noreferrer">
            Read source <ArrowUpRight size={14} />
          </a>
        )}
        {!short && !answer && (
          <button className="text-link purple" disabled={loading} onClick={explain}>
            <Sparkles size={14} />
            {failed ? "Retry explanation" : loading ? "Analyzing…" : "Why it matters"}
          </button>
        )}
      </div>
    </article>
  );
}

function Brief() {
  const { data, ...loading } = useResource<{ brief: { brief_date: string; content: string } | null }>(
    "/api/daily-brief",
  );
  const { data: insights } = useResource<{ insights: { type: string; content: string }[] }>("/api/insights");
  return (
    <section className="panel detail">
      {data ? (
        <>
          <h2>Morning brief · {data.brief?.brief_date ?? "No edition yet"}</h2>
          <p className="answer">{copy(data.brief?.content)}</p>
        </>
      ) : (
        <Pending {...loading} />
      )}
      {insights?.insights?.map((i, k) => (
        <p key={k}>
          <b className="purple">{pretty(i.type)}</b> {i.content}
        </p>
      ))}
    </section>
  );
}

function Gainers() {
  const [fo, set] = useState(false);
  const { data, ...loading } = useResource<{ all_gainers: GainerStock[]; fo_gainers: GainerStock[] }>(
    "/api/top-gainers",
    300000,
  );
  const rows = fo ? data?.fo_gainers : data?.all_gainers;
  return (
    <section className="panel detail">
      <div className="panel-head">
        <h2>Top gainers</h2>
        <div className="switch">
          <button aria-pressed={!fo} onClick={() => set(false)}>
            All
          </button>
          <button aria-pressed={fo} onClick={() => set(true)}>
            F&amp;O
          </button>
        </div>
      </div>
      {rows ? (
        rows.length ? (
          rows.map((r) => (
            <details key={r.symbol}>
              <summary>
                {r.symbol} · ₹{r.last_price} <b className={tone(r.change_pct)}>{signed(r.change_pct, "%")}</b>{" "}
                · {compact(r.volume)} shares
              </summary>
              <p>
                {r.name} · {date(r.published_at)} · Prev ₹{r.prev_close} · High {r.high ?? "—"} · Low{" "}
                {r.low ?? "—"}
              </p>
              {r.related_news?.map((n, i) => (
                <p key={i}>
                  <a className="text-link" href={external(n.url)} target="_blank" rel="noreferrer">
                    {copy(n.headline)}
                  </a>{" "}
                  · {n.feed_name || n.source}
                </p>
              ))}
            </details>
          ))
        ) : (
          <p>No gainers available</p>
        )
      ) : (
        <Pending {...loading} />
      )}
    </section>
  );
}

export function Feed({
  preview = false,
  go,
  initial = "",
}: {
  preview?: boolean;
  go: Navigate;
  initial?: string;
}) {
  const [sector, select] = useState("All");
  const [query, search] = useState(initial);
  const [brief, show] = useState(false);
  const { data, ...loading } = useResource<{ events: RawEvent[] }>(
    "/api/events?limit=100&categories=" + sectors[sector],
    30000,
  );
  const events =
    data?.events.filter((e) => {
      if (e.meta?.event_type === "baseline" && !["gold_api", "fred_api"].includes(e.source)) return false;
      const a = e.enriched_events?.[0];
      return [e.headline, e.body, e.source, e.category, a?.summary, a?.sector, a?.tickers]
        .join(" ")
        .toLowerCase()
        .includes(query.trim().toLowerCase());
    }) ?? [];
  return (
    <>
      {!preview && (
        <>
          <div className="between wrap">
            <div className="filters">
              {Object.keys(sectors).map((s) => (
                <button key={s} aria-pressed={s === sector} onClick={() => select(s)}>
                  {s}
                </button>
              ))}
            </div>
            <input
              type="search"
              value={query}
              onChange={(e) => search(e.target.value)}
              placeholder="Search events, tickers…"
              aria-label="Search feed"
            />
          </div>
          <div className="between">
            <span className="muted">{events.length} results · Refresh every 30s</span>
            <button className="action" aria-pressed={brief} onClick={() => show(!brief)}>
              {brief ? "Hide" : "Show"} morning brief
            </button>
          </div>
          {brief && <Brief />}
          {sector === "Equities" && <Gainers />}
        </>
      )}
      {data ? (
        <>
          {loading.failed && <p className="down">Refresh failed. Showing previous results.</p>}
          <div className="two feed">
            {[true, false].map((isNews) => {
              const rows = events.filter((e) => news(e) === isNews);
              return (
                <section className="panel" key={String(isNews)}>
                  <div className="panel-head">
                    <h2>
                      {isNews ? (
                        <>
                          <Newspaper />
                          Market news
                        </>
                      ) : (
                        <>
                          <BellRing />
                          Market alerts
                        </>
                      )}
                    </h2>
                    {preview ? (
                      <button className="text-link" onClick={() => go("feed")}>
                        Full feed <ArrowRight size={14} />
                      </button>
                    ) : (
                      <small>{rows.length} events</small>
                    )}
                  </div>
                  {rows.length ? (
                    rows
                      .slice(0, preview ? 3 : undefined)
                      .map((e) => <Article key={e.id} event={e} short={preview} />)
                  ) : (
                    <div className="empty">No matching events</div>
                  )}
                </section>
              );
            })}
          </div>
        </>
      ) : (
        <Pending {...loading} />
      )}
    </>
  );
}

export function Narratives() {
  const { data, ...loading } = useResource<{ narratives: Narrative[] }>("/api/narratives");
  const [status, set] = useState("all");
  const rows = data?.narratives.filter((n) => status === "all" || n.status === status);
  return (
    <>
      <div className="filters">
        {["all", "active", "dormant", "resolved"].map((s) => (
          <button key={s} aria-pressed={s === status} onClick={() => set(s)}>
            {s}
          </button>
        ))}
      </div>
      {!rows ? (
        <Pending {...loading} />
      ) : !rows.length ? (
        <div className="empty">No matching narratives</div>
      ) : (
        <div className="two">
          {rows.map((n) => (
            <article className="panel detail" key={n.id}>
              <div className="byline">
                <span>{n.status}</span>
                {pretty(n.sector)}
                <time>{date(n.updated_at)}</time>
              </div>
              <h3>{n.title}</h3>
              <p>{n.summary}</p>
              <small>
                {n.event_ids?.length ?? 0} events · {n.tickers?.join(" · ")}
              </small>
            </article>
          ))}
        </div>
      )}
    </>
  );
}

type Message = { role: string; content: string; info?: string };
export function Chat() {
  const [history, save] = useState<Message[]>([]);
  const [text, edit] = useState("");
  const [busy, wait] = useState(false);
  const [failed, fail] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (history.length) end.current?.scrollIntoView({ block: "nearest" });
  }, [history]);
  async function ask() {
    const question = text.trim();
    if (!question || busy) return;
    wait(true);
    fail(false);
    edit("");
    const next = [...history, { role: "user", content: question }];
    save(next);
    try {
      const res = await submit("/api/chat", {
        question,
        history: history.slice(-8).map(({ role, content }) => ({ role, content })),
      });
      save([
        ...next,
        {
          role: "assistant",
          content: res.answer,
          info:
            res.context?.events_used +
            " events · " +
            res.context?.signals_used +
            " signals · " +
            res.elapsed_ms +
            " ms",
        },
      ]);
    } catch {
      fail(true);
      edit(question);
      save(history);
    } finally {
      wait(false);
    }
  }
  return (
    <section className="chat">
      <div className="panel-head">
        <h2>
          <Sparkles />
          {brand.name} AI
        </h2>
        <button
          className="action"
          disabled={busy}
          onClick={() => {
            save([]);
            edit("");
            fail(false);
          }}
        >
          New chat
        </button>
      </div>
      {!history.length && (
        <div className="prompts">
          <span className="logo" aria-hidden />
          <h2>What would you like to explore?</h2>
          <p className="muted">Ask about stored news, signals and macro indicators.</p>
          {[
            "Which narratives are gaining momentum?",
            "What could explain the latest crypto moves?",
            "Where do recent signals disagree?",
          ].map((q) => (
            <button className="action" key={q} onClick={() => edit(q)}>
              {q}
            </button>
          ))}
        </div>
      )}
      {history.map((m, i) => (
        <article key={i} className={"bubble " + m.role}>
          <p className="answer">{m.content}</p>
          {m.info && <small>{m.info}</small>}
        </article>
      ))}
      <div ref={end}>
        {busy ? "Reviewing events…" : failed ? "Unable to generate a response. Please retry." : null}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void ask();
        }}
        className="inline"
      >
        <input
          aria-label="Research question"
          placeholder="Ask about markets…"
          value={text}
          disabled={busy}
          onChange={(e) => edit(e.target.value)}
        />
        <button className="primary" aria-label="Send question" disabled={busy || !text.trim()}>
          <Send size={17} />
        </button>
      </form>
    </section>
  );
}
