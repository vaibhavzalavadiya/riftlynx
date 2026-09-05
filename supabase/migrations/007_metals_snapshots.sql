-- Step: metals_snapshots table for tracking precious metals price state
-- Used to compare current vs previous data and detect significant market events
-- Run this in Supabase SQL Editor

CREATE TABLE IF NOT EXISTS metals_snapshots (
  symbol          TEXT PRIMARY KEY,          -- 'XAU', 'XAG', 'XPT', 'XPD'
  name            TEXT NOT NULL,             -- 'Gold', 'Silver', etc.
  price_usd       DOUBLE PRECISION NOT NULL, -- price per troy ounce in USD
  price_inr       DOUBLE PRECISION,          -- price per troy ounce in INR
  prev_price_usd  DOUBLE PRECISION,          -- previous snapshot price for change calc
  change_pct      DOUBLE PRECISION DEFAULT 0,-- percent change from previous snapshot
  high_24h        DOUBLE PRECISION,          -- 24h high (if available)
  low_24h         DOUBLE PRECISION,          -- 24h low (if available)
  gold_silver_ratio DOUBLE PRECISION,        -- XAU/XAG ratio (only on XAU row)
  exchange_rate   DOUBLE PRECISION,          -- USD/INR rate at time of fetch
  updated_at      TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_metals_snapshots_updated ON metals_snapshots (updated_at);
