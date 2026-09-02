-- Step 2: enriched_events table for LLM-enriched data
-- Run this in Supabase SQL Editor

CREATE TABLE IF NOT EXISTS enriched_events (
  id               UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  event_id         UUID NOT NULL REFERENCES raw_events(id) ON DELETE CASCADE,
  tickers          TEXT[] DEFAULT '{}',        -- mentioned tickers/instruments, e.g. {'CL', 'WTI', 'BRENT'}
  sector           TEXT,                        -- e.g. 'energy', 'commodities', 'equities', 'crypto'
  sentiment_score  REAL NOT NULL DEFAULT 0,     -- -1.0 (bearish) to 1.0 (bullish)
  category         TEXT NOT NULL,               -- enrichment-level category (may refine raw_events.category)
  summary          TEXT NOT NULL,               -- one-line LLM-generated summary
  enriched_at      TIMESTAMPTZ DEFAULT NOW()
);

-- One enrichment per raw event
CREATE UNIQUE INDEX IF NOT EXISTS idx_enriched_events_event_id
  ON enriched_events (event_id);

-- Query indexes
CREATE INDEX IF NOT EXISTS idx_enriched_events_sentiment
  ON enriched_events (sentiment_score);

CREATE INDEX IF NOT EXISTS idx_enriched_events_sector
  ON enriched_events (sector);

CREATE INDEX IF NOT EXISTS idx_enriched_events_tickers
  ON enriched_events USING GIN (tickers);
