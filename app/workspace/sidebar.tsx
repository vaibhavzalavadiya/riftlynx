"use client";

import {
  Activity,
  AudioLines,
  BookOpen,
  ChartCandlestick,
  ChartNoAxesCombined,
  ChevronRight,
  Clock3,
  Command,
  Gauge,
  History,
  LayoutGrid,
  ListFilter,
  Menu,
  Newspaper,
  PanelLeftClose,
  Radar,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Star,
  X,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { brand } from "@/lib/brand";
import type { Market } from "@/lib/research";
import { AssetIcon, names, price, type Navigate } from "./common";

type Item = [string, string, LucideIcon];
const groups: { title: string; items: Item[] }[] = [
  {
    title: "Workspace",
    items: [
      ["overview", "Overview", LayoutGrid],
      ["markets", "Markets", ChartCandlestick],
      ["flow", "Order flow", AudioLines],
      ["watchlist", "Watchlist", Star],
    ],
  },
  {
    title: "Intelligence",
    items: [
      ["feed", "Live feed", Newspaper],
      ["signals", "Signals", Radar],
      ["narratives", "Narratives", BookOpen],
      ["ask", "Ask AI", Sparkles],
      ["credits", "AI Credits", Wallet],
    ],
  },
  {
    title: "Research",
    items: [
      ["strategies", "Strategy lab", ListFilter],
      ["risk", "Risk monitor", Gauge],
      ["analytics", "Analytics", ChartNoAxesCombined],
      ["history", "History", History],
    ],
  },
];
const pages: Item[] = [...groups.flatMap((g) => g.items), ["health", "Feed health", Activity]];
export const views = pages.map((p) => p[0]);

function Clock() {
  const [time, setTime] = useState("");
  useEffect(() => {
    const clock = setInterval(() => setTime(new Date().toISOString().slice(11, 19)), 1000);
    return () => clearInterval(clock);
  }, []);
  return (
    <span className="clock">
      <Clock3 size={14} />
      {time || "—"} UTC
    </span>
  );
}

function Finder({ markets, go, close }: { markets: Market[]; go: Navigate; close: () => void }) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const matches = (text: string) => text.toLowerCase().includes(query.trim().toLowerCase());
  const results = [
    ...markets
      .filter((m) => matches(m.symbol + " " + m.name + " " + names[m.asset]))
      .map((m) => ({
        label: (
          <>
            <AssetIcon asset={m.asset} />
            {m.name} · {m.symbol}
            <small>{price(m.points.at(-1)?.perp?.close)}</small>
          </>
        ),
        select: () => go("overview", m.asset),
      })),
    ...pages
      .filter((p) => matches(p[1]))
      .map(([key, name, Icon]) => ({
        label: (
          <>
            <Icon size={18} />
            {name}
            <ChevronRight size={16} />
          </>
        ),
        select: () => go(key),
      })),
    ...(query.trim()
      ? [
          {
            label: (
              <>
                <Search size={17} />
                Search feed for “{query}”
              </>
            ),
            select: () => go("feed", undefined, query),
          },
        ]
      : []),
  ];
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="finder"
      onCancel={close}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div
        onKeyDown={(e) => {
          if (e.key === "Enter" && e.target instanceof HTMLInputElement) {
            e.preventDefault();
            results[active]?.select();
          }
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            const i = (active + (e.key === "ArrowDown" ? 1 : -1) + results.length) % results.length;
            setActive(i);
            dialog.current?.querySelectorAll(".hit")[i]?.scrollIntoView({ block: "nearest" });
          }
        }}
      >
        <div className="find-top">
          <Search />
          <input
            autoFocus
            aria-label="Search"
            placeholder="Find a market, page or headline"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
          />
          <button aria-label="Close search" onClick={close}>
            <X size={18} />
          </button>
        </div>
        <div className="hits">
          {results.map((r, i) => (
            <button
              className={"hit " + (i === active ? "chosen" : "")}
              key={i}
              onMouseMove={() => setActive(i)}
              onClick={r.select}
            >
              {r.label}
            </button>
          ))}
        </div>
      </div>
    </dialog>
  );
}

export function Shell({
  children,
  view,
  markets,
  go,
  refresh,
  pending,
}: {
  children: ReactNode;
  view: string;
  markets: Market[];
  go: Navigate;
  refresh: () => void;
  pending: boolean;
}) {
  const [finding, find] = useState(false);
  const [drawer, open] = useState(false);
  const [mini, collapse] = useState(false);
  const menu = useRef<HTMLButtonElement>(null);
  const dismiss = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!drawer) return;
    const desktop = window.matchMedia("(min-width: 961px)");
    const close = () => open(false);
    const trigger = menu.current;
    dismiss.current?.focus();
    desktop.addEventListener("change", close);
    return () => {
      desktop.removeEventListener("change", close);
      trigger?.focus({ preventScroll: true });
    };
  }, [drawer]);
  const navigate: Navigate = (...args) => {
    find(false);
    open(false);
    go(...args);
  };
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        find(true);
      }
      if (e.key === "Escape") open(false);
    };
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  }, []);
  const title = view === "overview" ? "Market overview" : pages.find((p) => p[0] === view)?.[1];
  const missing = markets.filter((m) => !m.delta.current || m.kraken?.current === false).length;
  return (
    <div className={"shell" + (drawer ? " drawer" : "") + (mini ? " mini" : "")}>
      {drawer && <button className="shade" aria-hidden tabIndex={-1} onClick={() => open(false)} />}
      <aside className="rail" id="workspace-navigation">
        <div className="rail-top">
          <button className="brand" onClick={() => navigate("overview")} aria-label={brand.name + " home"}>
            <span className="logo" />
            <span className="wordmark">{brand.name}</span>
          </button>
          {drawer && (
            <button ref={dismiss} className="icon" aria-label="Close navigation" onClick={() => open(false)}>
              <X />
            </button>
          )}
        </div>
        <nav aria-label="Workspace">
          {groups.map((g) => (
            <div key={g.title}>
              <div className="nav-caption">{g.title}</div>
              {g.items.map(([key, label, Icon]) => (
                <button
                  key={key}
                  title={label}
                  aria-current={view === key ? "page" : undefined}
                  onClick={() => navigate(key)}
                >
                  <Icon />
                  <span>{label}</span>
                </button>
              ))}
            </div>
          ))}
        </nav>
        <div className="rail-end">
          <button
            title="Feed health"
            onClick={() => navigate("health")}
            aria-current={view === "health" ? "page" : undefined}
          >
            <Activity />
            <span>Feed health</span>
            <i className={missing ? "dot warn" : "dot"} />
          </button>
          <div className="lock" title="Research only. Trading disabled">
            <ShieldCheck />
            <span>
              Research mode<small>Trading disabled</small>
            </span>
          </div>
        </div>
      </aside>
      <div className="canvas" inert={drawer}>
        <header className="topbar">
          <button
            className="icon fold"
            title="Toggle sidebar"
            aria-label="Toggle sidebar"
            onClick={() => collapse(!mini)}
          >
            <PanelLeftClose />
          </button>
          <button
            ref={menu}
            className="icon menu"
            aria-label="Open navigation"
            aria-expanded={drawer}
            aria-controls="workspace-navigation"
            onClick={() => open(true)}
          >
            <Menu />
          </button>
          <div className="page-title">
            <span aria-hidden="true" className="mobile-brand"><span className="logo" aria-hidden />{brand.name}</span>
            <h1>{title}</h1>
          </div>
          <button className="search-trigger" onClick={() => find(true)} aria-label="Search markets or pages">
            <Search size={16} />
            <span>Search markets, news…</span>
            <kbd>
              <Command size={11} /> K
            </kbd>
          </button>
          <Clock />
          <button
            className="icon"
            title="Refresh data"
            aria-label="Refresh data"
            disabled={pending}
            onClick={refresh}
          >
            <RefreshCw className={pending ? "animate-spin" : ""} />
          </button>
          <button className="primary" onClick={() => navigate("ask")} aria-label="Ask AI">
            <Sparkles size={16} />
            <span>Ask AI</span>
          </button>
        </header>
        <main className="stage">
          {children}
          <small className="status-note">
            <ShieldCheck size={15} /> Research mode · Trading disabled <a className="text-link" href="/owner">Owner access</a>
          </small>
        </main>
      </div>
      {finding && <Finder markets={markets} go={navigate} close={() => find(false)} />}
    </div>
  );
}
