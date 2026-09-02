-- Step: crypto_snapshots table for tracking previous ticker state
-- Used to compare current vs previous data and detect significant market events
-- Run this in Supabase SQL Editor

CREATE TABLE IF NOT EXISTS crypto_snapshots (
  symbol          TEXT PRIMARY KEY,
  mark_price      DOUBLE PRECISION NOT NULL,
  spot_price      DOUBLE PRECISION,
  volume          DOUBLE PRECISION NOT NULL DEFAULT 0,
  turnover_usd    DOUBLE PRECISION NOT NULL DEFAULT 0,
  oi_usd          DOUBLE PRECISION NOT NULL DEFAULT 0,
  funding_rate    DOUBLE PRECISION,
  change_24h      DOUBLE PRECISION DEFAULT 0,
  high_24h        DOUBLE PRECISION,
  low_24h         DOUBLE PRECISION,
  best_bid        TEXT,
  best_ask        TEXT,
  updated_at      TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_crypto_snapshots_updated ON crypto_snapshots (updated_at);
