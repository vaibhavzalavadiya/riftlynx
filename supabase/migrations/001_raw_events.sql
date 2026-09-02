-- Step 1: raw_events table for ingestion pipeline
-- Run this in Supabase SQL Editor (or via supabase db push)

CREATE TABLE IF NOT EXISTS raw_events (
  id            UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  source        TEXT NOT NULL,              -- 'eia', 'newsapi', 'rss', 'coingecko', 'nse'
  category      TEXT NOT NULL,              -- 'crude_oil', 'natural_gas', 'equities', 'crypto'
  headline      TEXT NOT NULL,              -- human-readable title / description
  body          TEXT,                       -- full text body (nullable for price events)
  url           TEXT,                       -- deduplicate key for news; null for price events
  external_id   TEXT NOT NULL,              -- source-specific ID for dedup (e.g. EIA series+period)
  meta          JSONB DEFAULT '{}'::jsonb,  -- flexible bag for source-specific fields
  published_at  TIMESTAMPTZ NOT NULL,       -- when the event originally occurred
  ingested_at   TIMESTAMPTZ DEFAULT NOW()
);

-- Dedup index: prevent re-inserting the same event from the same source
CREATE UNIQUE INDEX IF NOT EXISTS idx_raw_events_dedup
  ON raw_events (source, external_id);

-- Query indexes
CREATE INDEX IF NOT EXISTS idx_raw_events_category
  ON raw_events (category);

CREATE INDEX IF NOT EXISTS idx_raw_events_published
  ON raw_events (published_at DESC);
