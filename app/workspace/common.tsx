"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertCircle, Droplet, Layers3, LoaderCircle } from "lucide-react";

export function AssetIcon({ asset }: { asset: string }) {
  return (
    <span className={"coin " + asset.toLowerCase()} aria-hidden>
      {asset === "BTC" ? (
        <span>₿</span>
      ) : asset === "ETH" ? (
        <svg viewBox="0 0 20 28">
          <path fill="#fff" d="M10 1 2 14l8 4 8-4zM2 16l8 11 8-11-8 5z" />
          <path fill="#aabbff" d="M10 1v17l8-4zM10 21v6l8-11z" />
        </svg>
      ) : asset === "SOL" ? (
        <svg viewBox="0 0 24 24" fill="currentColor">
          <path fill="#56f9c7" d="M5 3h18l-4 4H1Z" />
          <path fill="#65bbff" d="M1 10h18l4 4H5Z" />
          <path fill="#bc79ff" d="M5 17h18l-4 4H1Z" />
        </svg>
      ) : asset === "OIL" ? (
        <Droplet fill="currentColor" />
      ) : (
        <Layers3 />
      )}
    </span>
  );
}

export function useResource<T>(url: string | null, every = 60000, fallback?: () => Promise<T>) {
  const [record, setRecord] = useState<{ url: string; data?: T; failed: boolean; locked?: boolean }>();
  const [version, setVersion] = useState(0);
  const reload = useCallback(() => setVersion((n) => n + 1), []);
  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    const signal = controller.signal;
    let pending = false;
    async function run(path: string) {
      if (pending) return;
      pending = true;
      try {
        const res = await fetch(path, { signal, cache: "no-store" });
        if (res.status === 401 && !signal.aborted) {
          setRecord({ url: path, failed: true, locked: true });
          return;
        }
        if (!res.ok && (!fallback || res.status !== 502)) throw new Error();
        const data = res.ok ? await res.json() : await fallback!();
        if (!signal.aborted) setRecord({ url: path, data, failed: false });
      } catch {
        if (!signal.aborted)
          setRecord((prev) => ({
            url: path,
            data: prev?.url === path ? prev.data : undefined,
            failed: true,
          }));
      } finally {
        pending = false;
      }
    }
    void run(url);
    const timer = setInterval(() => {
      if (!document.hidden) void run(url);
    }, every);
    window.addEventListener("riftlynx:refresh", reload);
    return () => {
      controller.abort();
      clearInterval(timer);
      window.removeEventListener("riftlynx:refresh", reload);
    };
  }, [url, every, reload, version, fallback]);
  const current = record?.url === url ? record : null;
  return { data: current?.data, failed: current?.failed, locked: current?.locked, reload };
}

export function Pending({ failed, locked, reload }: { failed?: boolean; locked?: boolean; reload: () => void }) {
  if (locked) return <div className="empty"><a className="text-link" href="/owner">Sign in for owner access</a></div>;
  return (
    <div className="empty" role="status">
      {failed ? (
        <>
          <AlertCircle /> Data unavailable{" "}
          <button className="action" onClick={reload}>
            Retry
          </button>
        </>
      ) : (
        <>
          <LoaderCircle className="animate-spin" /> Loading…
        </>
      )}
    </div>
  );
}

export async function submit(path: string, body: object, method = "POST") {
  const res = await fetch(path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: method === "DELETE" ? undefined : JSON.stringify(body),
  });
  if (res.status === 401) window.location.assign("/owner");
  const result = await res.json();
  if (!res.ok || !result.ok) throw new Error("Request failed");
  return result;
}

export const pretty = (s: string) => s?.replaceAll("_", " ") || "Other";
export const date = (s: string) =>
  new Date(s).toLocaleString("en-GB", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
export const amt = (n?: number | null) =>
  n == null ? "—" : n.toLocaleString("en-US", { maximumFractionDigits: 5 });
export const price = (n?: number | null) =>
  n == null
    ? "—"
    : n.toLocaleString("en-US", {
        style: "currency",
        currency: "USD",
        minimumFractionDigits: 2,
        maximumFractionDigits: 5,
      });
export const compact = (n: number) =>
  new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 }).format(n);
export const tone = (v?: number | null) => (v == null || v === 0 ? "neutral" : v > 0 ? "up" : "down");
export const names: Record<string, string> = {
  BTC: "Bitcoin",
  ETH: "Ethereum",
  SOL: "Solana",
  XAUT: "Gold",
  SILVER: "Silver",
  OIL: "Crude oil",
};
export type Navigate = (view: string, asset?: string, query?: string) => void;
