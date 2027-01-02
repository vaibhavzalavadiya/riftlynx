"use client";

import { useEffect, useRef, useState } from "react";
import { deltaDetail } from "@/lib/delta";
import { publicFetch } from "./public-data";
import { readFlow, flowSession, PUBLIC_SOCKET, subscription, type FlowSnapshot } from "@/lib/market-flow";
import { fresh } from "@/lib/flow-analysis";

type Props = { symbol: string; initial: FlowSnapshot | null; stream: boolean };

export function useFlow({ symbol, initial, stream }: Props) {
  const seed = useRef(initial);
  const [state, setState] = useState(() => ({
    view: flowSession(symbol).view(initial, initial?.asOf ?? 0),
    connected: false,
  }));
  useEffect(() => {
    if (initial && initial.asOf > (seed.current?.asOf ?? 0)) seed.current = initial;
  }, [initial]);

  useEffect(() => {
    if (stream && !seed.current?.depth && !seed.current?.position) seed.current = null;
    let disposed = false,
      nextAttempt = 0,
      nextPoll = 0,
      backoff = 2000,
      lastMessage = 0;
    let socket: WebSocket | null = null;
    let session = flowSession(symbol);
    let poll: AbortController | null = null;

    function disconnect() {
      const old = socket;
      socket = null;
      old?.close();
      if (lastMessage) session = flowSession(symbol);
      lastMessage = 0;
    }
    function reconnect() {
      disconnect();
      nextAttempt = Date.now() + backoff;
      backoff = Math.min(60000, backoff * 2);
    }
    function connect() {
      try {
        const ws = new WebSocket(PUBLIC_SOCKET);
        socket = ws;
        const opened = Date.now();
        nextAttempt = opened + 20000;
        ws.onopen = () => {
          if (ws === socket) ws.send(subscription(symbol));
        };
        ws.onmessage = (event) => {
          if (ws !== socket) return;
          try {
            if (session.ingest(JSON.parse(event.data))) {
              lastMessage = Date.now();
              backoff = 2000;
            }
          } catch {
            reconnect();
          }
        };
        ws.onclose = ws.onerror = () => {
          if (ws === socket) reconnect();
        };
      } catch {
        reconnect();
      }
    }
    async function refresh() {
      poll = new AbortController();
      try {
        const res = await fetch("/api/research/flow?symbol=" + symbol, {
          cache: "no-store",
          signal: poll.signal,
        });
        if (!res.ok) return;
        let data: FlowSnapshot = await res.json();
        if (stream && !disposed && !data.depth && !data.position && !data.tape) {
          data = await readFlow(symbol, (kind, key) => deltaDetail(kind, key, publicFetch));
        }
        if (!disposed && data.symbol === symbol && data.asOf > (seed.current?.asOf ?? 0)) seed.current = data;
      } catch {
        // Keep the observation time of the last good snapshot so stale checks still apply.
      } finally {
        poll = null;
      }
    }
    function tick() {
      if (document.hidden) {
        disconnect();
        return;
      }
      const now = Date.now();
      if (socket && (lastMessage ? now - lastMessage > 20000 : now >= nextAttempt)) reconnect();
      if (stream && !socket && now >= nextAttempt) connect();
      const connected = lastMessage > 0;
      const view = session.view(seed.current, now);
      const interval =
        connected &&
        fresh(view.position, now, 20) &&
        fresh(view.depth, now, 15) &&
        fresh(view.tape, now, 15) &&
        fresh(view.funding, now, 90)
          ? 60000
          : 15000;
      if (!poll && now >= nextPoll && now - (seed.current?.asOf ?? 0) >= interval) {
        nextPoll = now + 15000;
        void refresh();
      }
      setState({ view, connected });
    }
    // Start the new symbol immediately rather than waiting for the first timer.
    const firstTick = setTimeout(tick, 0);
    const timer = setInterval(tick, 1000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      disposed = true;
      disconnect();
      poll?.abort();
      clearTimeout(firstTick);
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [symbol, stream]);
  return state;
}
