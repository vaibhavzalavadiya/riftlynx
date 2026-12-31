This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

For the **Nexovue research workspace**, open [Market overview](http://localhost:3000/)
on an existing development server. To run only the web app on loopback, use
`npm run dev:research`. The regular `dev` command also launches the ingestion worker.
See [market research](RESEARCH.md) for data sources, interpretation and limits.

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.

## Delta India candle collection

The optional worker polls public Delta India REST data at startup and every five minutes.
Each poll stores the latest mark price, volume, 24h USD turnover and price change
for every operational perpetual tagged crypto by Delta in delta_crypto_monitor.
Use observed_at equal to the latest batch timestamp for the current universe.
Older rows may represent suspended or delisted products.

Ten core symbols in lib/delta.ts always receive 4h and 15m candles when available.
Up to five more get these intervals based on highest positive 24h USD turnover
among non-core crypto. Previous promotions from the last 30 minutes retain
their slots while in the top ten, then free slots go to the highest ranks.
Demotion stops new candle collection and preserves history. This ranking only
allocates data coverage. It does not generate signals or use the 6x strategy.

XAUTUSD (Tether Gold),
SILVERUSD (silver token) and OILUSD (US crude oil fund token) use 1h and 15m.
These are token perpetuals. Keep their histories separate from spot and direct commodity futures.
The collector requires no exchange credentials and sends no orders.

1. Apply supabase/migrations/017_delta_candles.sql and then 018_delta_research.sql
   once in the target Supabase project. Skip migrations already applied.
2. Configure SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY on the web server.
   Use the same strong CRON_SECRET on web and worker. The standalone Node worker
   needs its own process environment and does not load Next's .env.local.
   Leave DELTA_BASE_URL unset for India.
3. Set DELTA_CANDLES_ENABLED=true on the worker and restart it with the updated environment.
   The worker uses the existing local HTTP APP_URL. For a single run, send POST
   /api/ingest/delta-candles with an Authorization header containing Bearer followed
   by a space and the cron secret. Check the JSON ok flag even on HTTP 200 for
   partial results, unavailable products, missing forming bars and gaps.

The first poll requests seven days plus the current bar. Each subsequent poll
checks that rolling window, refetches from the earliest missing closed interval,
and always refreshes the last closed and current bars. Older rows are retained.

After the live refresh, each poll processes up to eight historical pages,
newest weeks first, for core, promoted and commodity series. The target is
90 days rounded outward to whole UTC weeks aligned to the Unix epoch,
limited by product launch dates. A page covers one series and at most 672 bars.
Completed pages in delta_history_pages are skipped across restarts. Incomplete
pages retry after six hours. The current partial week is covered by live refresh.
The API returns history.remaining (including deferred pages), history.completed
(this poll) and history.incomplete (pages with issues this poll or awaiting retry).
An ok response can still have pending backfill. For a fresh 36-series installation
allow several hours at five-minute intervals. The target limits backfill only,
so plan storage for ongoing growth. If candles are removed manually, clear the
corresponding completed checkpoints to allow repair.

Missing bars
are never synthesized. Use is_closed = true for research and order by open_time
(UTC Unix seconds). Volume is the raw exchange candle volume.

Run offline tests with Node 22.14 or compatible using
`node --experimental-strip-types --test scripts/delta.test.mjs`.

## Crypto 6× volume scanner

This research-only scanner covers all operational Delta India crypto perpetuals
including light coverage. It uses the shared public candle client directly so
a symbol need not be promoted before it can qualify. It runs independently
of the historical collector and existing news alerts. It places no orders.

Apply supabase/migrations/019_delta_volume_scans.sql once. Use the same Supabase
and cron settings as above and set DELTA_VOLUME_SCANNER_ENABLED=true on the
worker to poll at startup and every five minutes. For a single scan, POST to
/api/ingest/volume-scanner with the same bearer secret. The response reports
changed research events and per-symbol errors. Inspect delta_volume_scans for
stored decisions, filtering out quiet rows to see spikes. The table is private.

- Evaluate the most recently closed UTC 4h bar against the arithmetic mean of
  the 20 consecutive closed 4h bars before it. Require a positive mean and
  volume at least six times that mean. Leading padding is ignored.
- The first of the following four closed 15m bars to close strictly above the
  spike high or below its low confirms up or down. Ignore wicks and ties.
  Store the confirming close time in Unix seconds, never the start of that bar.
- A full hour without confirmation expires the spike. Missing data blocks
  the decision and is retried. Unresolved pending spikes become incomplete
  after 24 hours. A missing baseline is retried while its 4h bar is the latest.
- Each symbol and spike opening time has one row. Completed evaluations are
  frozen. Pending rows resume after restart. This live scanner does not replay
  entire 4h windows missed during downtime or backtest profitability.

Run both suites with
`node --experimental-strip-types --test scripts/delta.test.mjs scripts/volume-scanner.test.mjs`.
