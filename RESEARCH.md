# Riftlynx market research

## Open the terminal

Open [Market overview](http://localhost:3000/) in a running development instance.
If the app is stopped, run `npm run dev:research` with Node 22.14 or compatible
and open the URL printed by Next.js. This starts the web app on loopback
without launching the worker. The charts and order book use public data
and do not require Supabase, API keys or migrations. Live trading is disabled.

Use the sidebar or Ctrl/Cmd + K to switch views. The mobile menu opens from
the top left. Old links to `/research` and `/analytics` redirect to the
corresponding workspace views.

- **Overview** pairs closed prices with the selected contract's live order
  book, taker volumes, open interest, funding and competing explanations.
  The book shows seven levels per side by default. Select five or ten to
  adjust the display. Liquidity calculations use all available paired levels
  up to ten. The news and alerts below the chart cover the entire feed.
- **Markets** adds spot comparisons, correlations, economic indicators
  and a searchable list of operational crypto perpetuals. Its promotion
  candidates use current turnover alone. The worker separately retains
  recent high-ranking promotions as described in the README.
- **Order flow** expands the analysis and liquidity observations.
  **Feed health** shows candle gaps and response times. **Risk monitor**
  measures per-bar sample volatility of log returns and maximum drawdown
  from closed prices, without portfolio assumptions.
- **Strategy lab** reads the latest 4h window of saved scanner results
  in development. When unavailable, or in production, it computes a
  ten-contract public preview on demand without storing results. The table
  shows coverage and the last check time. The scheduled scanner is separate.
- **Live feed**, **Signals**, **Narratives**, **Watchlist**, **History**
  and **Analytics** use existing database-backed routes. Adding or removing
  tickers and saving journal entries write to the configured database.
  **Ask AI** and event explanations use the existing model integration only
  on request. The order-flow analysis runs locally without an LLM.

Select a market and choose 15m, 1h or 4h. Each view covers 96 closed intervals
(24 hours, 4 days or 16 days). A sparkline covers the last 24 hours at the
selected resolution. Hover, tap or use the chart's arrow keys to inspect an
interval. The timestamp labels its UTC start. On crypto charts use **Kraken
spot** to compare the spot line with the perpetual candles. A selected view
can be reopened directly, for example [ETH at 1h](http://localhost:3000/research?asset=ETH&interval=1h).

## Sources and boundaries

| Delta India perpetual | Spot pair on Kraken | Comparison |
| --- | --- | --- |
| BTCUSD | XBTUSD | USD per bitcoin |
| ETHUSD | ETHUSD | USD per ether |
| SOLUSD | SOLUSD | USD per solana |
| XAUTUSD | — | Tether Gold token |
| SILVERUSD | — | Silver token |
| OILUSD | — | US crude oil fund token |

The last three series represent token exposure. Their prices and volumes cannot
stand in for direct spot metals, COMEX contracts or WTI futures. Charts show
their contract volume and omit the spot overlay. The existing 6× scanner remains limited
to crypto. Its separate decisions and the news feed do not drive these charts.

[Delta candles](https://docs.delta.exchange/#get-historical-ohlc-candles) and
[Kraken OHLC](https://docs.kraken.com/api-reference/market-data/get-ohlc-data)
are fetched by the server when the page loads. A normal snapshot requests six
Delta and three Kraken series. No new service, database table or paid subscription
was added. The page refreshes after the next close while visible, retries missing
feeds after a minute, and supports manual refresh. The separate activity panel
streams only the selected instrument.
The existing Delta ingestion worker has separate storage and scheduling.

Kraken comparisons are enabled in development. To opt in for a production
build, set `RIFTLYNX_KRAKEN_ENABLED=true` on the server. Delta data is
enabled on the home page in both modes. Public endpoint access alone does not establish
redistribution rights. [Kraken's API usage notice](https://docs-legacy.kraken.com/api/docs/guides/global-intro/)
calls for prior permission for some uses including non-personal commercial use.
Before distributing data, check both providers' terms for the intended use,
retention, permitted audience and cost. No commercial license was obtained.

## Reading the evidence

- **Data quality.** The server aligns candles to the same UTC boundary. It drops
  Kraken's uncommitted last entry and excludes Delta's forming candles. Missing
  buckets, zero trade counts on Kraken and zero volume on Delta leave gaps.
  Feed latency measures the elapsed fetch and processing time. It cannot measure
  the age of the last individual trade.
- **Basis.** The closing premium in basis points is
  `10000 × (Delta perpetual close / Kraken spot close − 1)`. A positive
  number means a premium. The standardized gap uses the prior 95 paired
  observations, sample standard deviation and no current-bar data in its baseline.
  A gap or flat baseline prevents a score. The z-score is descriptive and
  has no assigned probability of profit.
- **Relative moves.** Compare the latest close with the close four intervals
  earlier. A rising perpetual can lose ground if spot rose more. The prices
  alone cannot distinguish a change in funding expectations from thin liquidity
  or differences in last-trade timing. Check quotes, depth, funding and costs
  before treating any discrepancy as a research candidate.
- **Co-movement.** The matrix uses Pearson correlation of 95 synchronized
  close-to-close log returns on Delta. A missing or inactive candle, or a
  constant return series, suppresses the corresponding row and column. The
  strongest absolute relationship is a description of this sample. It cannot
  establish leadership, institutional intent or causality.

## Market activity

Open [BTC market activity](http://localhost:3000/?view=flow&asset=BTC).
The chart interval controls historical bars only. Switching the
selected instrument changes the live subscription. No private channel, account,
exchange credential or order endpoint is used.

The server reads public trades, L2 order book, ticker and product metadata for
the selected contract. The public GET route
`/api/research/flow?symbol=BTCUSD` accepts the six contracts above. The browser
subscribes to Delta India's [public channels](https://docs.delta.exchange/#public-channels)
on `wss://public-socket.india.delta.exchange`. Overriding the REST origin
disables this socket to avoid mixing venues. The panel redraws once a second.
It checks the REST snapshot every minute with healthy streams, or every 15s
in fallback mode. A silent connection is restarted after 20s with backoff.
Hidden tabs disconnect.

| Observation | Meaning and limits |
| --- | --- |
| Taker flow | A taker buyer adds contracts and a taker seller subtracts them. The stream uses the trailing 60 one-second buckets. The REST fallback uses the exchange's latest prints and displays their actual span. |
| Session CVD | Cumulative net contracts observed over one socket connection. REST samples never enter this sum. It resets on reconnect, reload, tab hiding, instrument changes or leaving the streaming views. No backfill of missed trades. |
| Liquidity | The nearest ten price levels per side, trimmed to equal counts. Imbalance equals (bid size − ask size) / total size. Spread is relative to the midpoint. Depth changes compare equally sized ladders whose actual prices can move. |
| Open interest | Contract count is tracked separately from exchange-reported USD value and its 6h change. Counts and mark/index changes compare timestamped observations at least 10s and at most 75s apart. Each position has two sides. |
| Funding | Delta quotes percentage points per product interval. A quote of 0.01 is 0.01%. The interval comes from product metadata or the funding stream. A missing interval stays unknown. The quote can change before settlement. See [Delta's funding calculation](https://www.delta.exchange/support/solutions?articleId=80001199725). |

The session is in memory. The exchange trade payload has no sequence guarantee
here, so treat CVD as observed activity. Equal timestamps can represent distinct
fills. A stream gap, browser suspension or lost event can affect totals. This
panel makes no database writes and is unsuitable as a historical tick archive.

### Second-level analysis

This is a deterministic hypothesis engine. It separates the observed move,
a competing explanation and a check that could weaken the hypothesis. It compares
price movement with taker concentration, book changes, the underlying index,
contract count and funding. The live mark–index comparison uses Delta's own
reference, independently of the closed Delta–Kraken chart.

- Flow interpretation requires at least ten prints spanning 2–120 seconds, a
  trade within 30s, a book within 20s, and no more than 15s between the two.
  It also requires at least five levels per side, a spread of at most 20 bp
  and no rejected stream messages in the past minute.
- The sample price change compares volume-weighted prices in the first and
  last occupied seconds. A single fill representing at least 60% of volume
  overrides directional interpretations. Otherwise a taker share of at least
  60% indicates imbalance. A move within one spread or 1 bp, whichever is
  larger, suggests testing for absorption. A widening spread alongside a 30%
  or larger drop in opposing depth raises a competing liquidity explanation.
- Ticker commentary expires after 30s and funding commentary after 120s.
  Mark and index changes within 1 bp of one another support checking for a
  wider market move. Simultaneous changes cannot identify a specific trader.

These thresholds are initial research choices. They have no measured win
probability. The panel does not generate orders, alerts or paper trades.

## Research sequence

1. Before extending the feed list, record symbols, contract sizes, currency,
   expiry and session rules, event and receipt timestamps, rights and costs.
   Preserve the distinction between spot, token, perpetual and dated futures.
2. Archive synchronized observations where permitted. For quotes and trades,
   measure gaps, sequence continuity, storage growth and VPS capacity before
   enabling unattended recording. Use order flow and open interest as evidence
   for competing explanations, with no claims about individual institutions.
3. Test hypotheses separately by market. Record the forecast horizon,
   observable inputs, alternative explanation and what would disprove it.
   Begin with volume continuation, divergence and lead–lag tests. Join news
   and macro releases by when they were first available.
4. Compare cost-adjusted results against simple baselines using walk-forward
   tests and a chronological holdout. Include spread, fees, funding, slippage,
   latency, sample size, net expectancy, profit factor and drawdown. Keep a
   record of failed variants and performance by regime.
5. Require manual review before any paper trial. Model-generated hypotheses,
   notifications and execution are outside this terminal. No order or Telegram
   integration is enabled here.

## Verification

Run `npm run test:research` for offline fixtures covering collection, promotion,
the volume scanner, comparisons, order flow and scenario logic. Use `npx tsc --noEmit` for type checks.
The terminal code lives in `app/workspace/`, `app/research/` and `lib/research.ts` and reuses
the public market readers in `lib/delta.ts`. The snapshot and stream adapters
are in `lib/market-flow.ts` and interpretation rules are in `lib/flow-analysis.ts`.
