"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { fetchBars } from "@/lib/delta";
import { publicFetch } from "./public-data";
import { researchMarkets, type Research } from "@/lib/research";
import type { FlowSnapshot } from "@/lib/market-flow";
import { Chart, Quotes, stamp } from "./chart";
import { Credits } from "../workspace/credits";
import { SetupPanel } from "./setup-panel";
import { MarketIntelligence } from "./market-intelligence";
import { supported } from "@/lib/market-intelligence";
import { ActivityPanels } from "./activity";
import { Shell, views } from "../workspace/sidebar";
import { type Navigate } from "../workspace/common";
import { Feed, Narratives, Chat } from "../workspace/intelligence";
import { Signals } from "../workspace/signals";
import { Analytics, Comparisons, Health, Risk, Lab } from "../workspace/metrics";

export default function Terminal({
  snapshot: server,
  flow,
  stream,
}: {
  snapshot: Research;
  flow: FlowSnapshot;
  stream: boolean;
}) {
  const [recovery, setRecovery] = useState<{ server: Research; data: Research }>();
  const snapshot = recovery?.server === server ? recovery.data : server;
  useEffect(() => {
    if (!stream || !server.markets.every(m => m.delta.error)) return;
    let cancelled = false;
    const now = Math.floor(Date.now() / 1000);
    void researchMarkets(fetchBars, publicFetch, now, server.resolution, !!server.markets[0].kraken)
      .then(data => {
        if (!cancelled && data.markets.some(m => !m.delta.error)) setRecovery({ server, data });
      });
    return () => { cancelled = true; };
  }, [server, stream]);
  const router = useRouter();
  const params = useSearchParams();
  const [pending, start] = useTransition();
  const active = params.get("view") ?? "overview";
  const view = views.includes(active) ? active : "overview";
  const { markets, resolution, step, end } = snapshot;
  const m = markets.find((m) => m.asset === params.get("asset")) ?? markets[0];
  const go: Navigate = (view, asset = m.asset, q) => {
    const next = new URLSearchParams({ view, asset, interval: resolution });
    if (q) next.set("q", q);
    window.history.pushState(null, "", "/?" + next);
    window.scrollTo(0, 0);
  };
  const change = useCallback(
    (interval: string) => {
      const next = new URLSearchParams(window.location.search);
      next.set("interval", interval);
      start(() => router.replace("/?" + next, { scroll: false }));
    },
    [router],
  );
  useEffect(() => {
    let last = Date.now();
    const retry = markets.some((m) => m.delta.missing || m.kraken?.missing);
    function update() {
      const now = Date.now();
      if (document.hidden || now - last < 30000) return;
      if (now >= (end + step + 5) * 1000 || (retry && now - last > 60000)) {
        last = now;
        start(() => router.refresh());
      }
    }
    const timer = setInterval(update, 5000);
    document.addEventListener("visibilitychange", update);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, [markets, end, step, router]);
  const refresh = () => {
    window.dispatchEvent(new Event("riftlynx:refresh"));
    start(() => router.refresh());
  };
  const chart = <Chart key={m.asset} market={m} resolution={resolution} change={change} pending={pending} />;
  return (
    <Shell view={view} markets={markets} go={go} refresh={refresh} pending={pending}>
      {["overview", "markets", "flow"].includes(view) && (
        <>
          <Quotes snapshot={snapshot} selected={m.asset} choose={(asset) => go(view, asset)} />
          {supported(m.symbol) && <SetupPanel key={"setup"+m.symbol} symbol={m.symbol} />}
          {supported(m.symbol) && <MarketIntelligence key={"ai:"+m.symbol} symbol={m.symbol} />}
          {view === "markets" ? (
            <>
              {chart}
              <Comparisons snapshot={snapshot} />
            </>
          ) : (
            <ActivityPanels
              key={"activity:"+m.symbol}
              symbol={m.symbol}
              initial={flow.symbol === m.symbol ? flow : null}
              stream={stream}
              open={view === "flow"}
              go={go}
              chart={chart}
            />
          )}
          <div className="between note">
            <span>
              {snapshot !== server && "Delta via browser · "}24h change · Last closed {resolution} candles · {stamp(end)} UTC
            </span>
            <button className="text-link" onClick={() => go("health")}>
              Feed health →
            </button>
          </div>
        </>
      )}
      {view === "overview" && <Feed preview go={go} />}
      {view === "feed" && <Feed key={params.get("q")} initial={params.get("q") ?? ""} go={go} />}
      {view === "narratives" && <Narratives />}
      {["signals", "watchlist", "history"].includes(view) && <Signals key={view} view={view} />}
      <div hidden={view !== "ask"}>
        <Chat />
      </div>
      {view === "strategies" && <Lab />}
      {view === "credits" && <Credits />}
      {view === "analytics" && <Analytics />}
      {["health", "risk"].includes(view) && (
        <>
          <div className="between">
            <p className="muted">96 closed intervals ending {stamp(end)} UTC</p>
            <div className="switch">
              {["15m", "1h", "4h"].map((r) => (
                <button key={r} aria-pressed={r === resolution} onClick={() => change(r)}>
                  {r}
                </button>
              ))}
            </div>
          </div>
          {view === "health" ? <Health snapshot={snapshot} /> : <Risk snapshot={snapshot} />}
        </>
      )}
    </Shell>
  );
}
