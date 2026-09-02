-- Step 7: outcomes table (feedback loop for signals)
-- Run this in Supabase SQL Editor

CREATE TABLE IF NOT EXISTS outcomes (
  id              UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  connection_id   UUID NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
  acted_on        BOOLEAN NOT NULL DEFAULT FALSE,
  outcome         TEXT CHECK (outcome IN ('win', 'loss', 'neutral', 'no_action', 'pending')),
  notes           TEXT,
  pnl_percent     REAL,
  created_at      TIMESTAMPTZ DEFAULT NOW(),
  updated_at      TIMESTAMPTZ DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_outcomes_connection_id ON outcomes (connection_id);
CREATE INDEX IF NOT EXISTS idx_outcomes_outcome ON outcomes (outcome);
