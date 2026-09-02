# Master Build Prompt — Finance News-Intelligence System

*Paste this whole thing into Cursor / Claude Code / Windsurf / any AI coding tool to start building.*

---

## Project brief

Build a real-time finance news-intelligence system ("Jarvis-style") that:
1. Ingests live news + price data for crude oil, natural gas, Indian stock market (NSE/BSE), and crypto
2. Tags and scores every incoming event automatically
3. Stores events with vector embeddings so the system has long-term memory
4. Detects when a new event connects to a past event (the "connect the dots" layer)
5. Surfaces a high-confidence signal only when a real connection is found — not on every headline
6. Displays everything on a web dashboard (UI-first, no external alert channel for now), with a feedback log to track which signals led to real trades

This is a personal research/trading-support tool — the goal is faster, better-informed decisions, not automated trading or guaranteed prediction.

---

## Tech stack (use exactly this — no substitutions without asking)

- **Frontend**: Next.js (App Router) + Tailwind CSS — this is the primary interface, no external alert channel for now
- **Backend**: Next.js API routes
- **Database + vector store**: Supabase (Postgres + pgvector extension) — one service for both relational data and embeddings
- **Cron/scheduling**: Vercel Cron (or Trigger.dev if Vercel Cron's limits are too tight)
- **Realtime UI updates**: Supabase Realtime (Postgres change subscriptions) so the dashboard updates live without polling
- **Embeddings**: OpenAI `text-embedding-3-small`
- **LLM**: DeepSeek V4 Flash 0731 via OpenRouter API, single model, varying `reasoning_effort` parameter (`default` / `high` / `xhigh`) by call type — do not introduce a second LLM vendor unless explicitly told to

## Data sources (all free-tier to start)

- News: NewsAPI.org free tier + RSS feeds (Moneycontrol, Economic Times, Reuters)
- Commodities (crude oil, nat gas): EIA API (free, official US gov data)
- Indian equities: NSE/BSE public endpoints (delayed data acceptable for MVP)
- Crypto: CoinGecko API free tier

---

## Build order — build and verify each step before moving to the next. Do not skip ahead.

### Step 1 — Ingestion only, no LLM, no vector store
- Set up Supabase project, create a `raw_events` table (id, source, headline, body, url, category, published_at, ingested_at)
- Write a cron job that pulls from each data source every 10-15 min and inserts new events, deduplicated by URL
- Goal: prove real-time data is flowing reliably for a full day before touching anything else

### Step 2 — Enrichment
- Add an `enriched_events` table (event_id, tickers[], sector, sentiment_score, category, summary)
- For each new raw event, call DeepSeek V4 Flash 0731 (`reasoning_effort: default`) with a structured-output prompt that extracts: mentioned tickers/instruments, sector, sentiment (-1 to 1), one-line summary
- Validate output quality manually on 20-30 real events before trusting it

### Step 3 — Memory (embeddings)
- Add a `vector` column (pgvector) to `enriched_events`
- On enrichment, embed the summary text via `text-embedding-3-small`, store the vector
- Write a similarity-search function (cosine similarity, top-k=5, over the last 90 days)
- Validate: manually check that similarity search actually returns sensible related past events, not noise

### Step 4 — Connector (the "dots" layer)
- For every new enriched event, run the similarity search from Step 3
- If any past event scores above a similarity threshold (start at 0.75, tune later), send both events to DeepSeek V4 Flash 0731 with `reasoning_effort: high` and this prompt shape:
  > "Event A: {text A}. Event B: {text B}. Do these two events causally or thematically connect in a way that could move the price of {instrument}? Return JSON: {confidence: 0-100, mechanism: one or two lines, instruments_affected: []}"
- Store results in a `connections` table

### Step 5 — Signal formatting
- When a `connections` row has confidence ≥ 70, format it into a structured "signal" record — no external push, this just prepares the data for the UI
- Signal format must include: confidence score, the two linked events with dates, the mechanism (1-2 lines), affected instrument(s), and a "check against watchlist" flag — no vague "market moved" language
- For the highest-confidence signals (≥85, or user-configurable), optionally re-run through DeepSeek V4 Flash 0731 with `reasoning_effort: xhigh` for a deeper final write-up before it's marked ready for the UI

### Step 6 — Web dashboard (primary interface)
- Build the Next.js frontend as the main way you interact with the system — this is not an afterthought, it's the product
- Use Supabase Realtime so new events/signals appear live without refreshing
- Views needed:
  - **Live feed** — raw + enriched events streaming in, filterable by category (crude oil, nat gas, equities, crypto)
  - **Signals panel** — high-confidence connections (≥70), sorted by confidence, each expandable to show the full mechanism and linked events
  - **Watchlist view** — tied to your existing scored stock list ([[trading-system]] frameworks), shows which watchlist names have active signals
  - **Historical log** — all past connections, filterable by date/instrument/confidence, for reviewing what the system caught
- Keep the layout simple: a feed + filter sidebar + detail panel on click — not a busy multi-chart analytics dashboard

### Step 7 — Feedback loop
- Add an `outcomes` table where each signal (from the dashboard) can be manually tagged: acted on? outcome (win/loss/no action)? notes — this tagging happens directly in the UI (a button/form on each signal card)
- This becomes the data for tightening the confidence threshold over time — do not build any auto-tuning logic yet, just log data cleanly

---

## Non-negotiable constraints

- Gate every LLM call with the vector similarity filter first — never send raw unfiltered news to the connector step
- One LLM vendor (DeepSeek V4 Flash 0731 via OpenRouter), reasoning effort varies by call type, not model
- No auto-trading, no order execution — this system informs decisions, it does not make them
- No external alert channel for now — everything surfaces in the web dashboard only
- Every signal must be traceable back to the specific events and confidence score that generated it — no black-box outputs
- Build and validate each step before starting the next — do not scaffold all 7 steps at once

---

## What to build right now

Start with **Step 1 only**: Supabase schema + one working ingestion cron job pulling from one data source (pick EIA for crude oil/nat gas — cleanest free API to start with). Show me the schema and the cron job code before moving to Step 2.

*(Note: Steps 2-7 will eventually feed into a single Next.js web dashboard — no Telegram or other external alert channel in this version.)*
