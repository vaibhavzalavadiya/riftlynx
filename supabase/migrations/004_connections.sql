-- Step 4: connections table (the "dots" layer)
-- Run this in Supabase SQL Editor

CREATE TABLE IF NOT EXISTS connections (
  id                    UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  event_a_id            UUID NOT NULL REFERENCES raw_events(id) ON DELETE CASCADE,
  event_b_id            UUID NOT NULL REFERENCES raw_events(id) ON DELETE CASCADE,
  similarity_score      REAL NOT NULL,
  confidence            INT NOT NULL,              -- 0 to 100
  mechanism             TEXT NOT NULL,              -- 1-2 lines explaining causal/thematic connection
  instruments_affected  TEXT[] DEFAULT '{}',        -- e.g. {'WTI', 'BRENT', 'OIL'}
  deep_writeup          TEXT,                       -- optional deep write-up for confidence >= 85
  created_at            TIMESTAMPTZ DEFAULT NOW(),
  CONSTRAINT chk_diff_events CHECK (event_a_id != event_b_id)
);

-- Unique pair index (prevent duplicate evaluation of the same pair in either order)
CREATE UNIQUE INDEX IF NOT EXISTS idx_connections_pair
  ON connections (LEAST(event_a_id, event_b_id), GREATEST(event_a_id, event_b_id));

-- Query indexes
CREATE INDEX IF NOT EXISTS idx_connections_confidence
  ON connections (confidence DESC);

CREATE INDEX IF NOT EXISTS idx_connections_created
  ON connections (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_connections_instruments
  ON connections USING GIN (instruments_affected);
