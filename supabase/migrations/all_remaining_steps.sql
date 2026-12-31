-- ============================================================================
-- Riftlynx: Complete Schema Migration (Steps 3, 4, 5, 7)
-- Run this in Supabase SQL Editor
-- ============================================================================

-- 1. Enable pgvector extension
CREATE EXTENSION IF NOT EXISTS vector;

-- 2. Add embedding column to enriched_events
ALTER TABLE enriched_events
  ADD COLUMN IF NOT EXISTS embedding vector(1536);

-- 3. HNSW index for vector similarity search
CREATE INDEX IF NOT EXISTS idx_enriched_events_embedding
  ON enriched_events USING hnsw (embedding vector_cosine_ops);

-- 4. Similarity match RPC function
CREATE OR REPLACE FUNCTION match_enriched_events (
  query_embedding vector(1536),
  match_threshold float DEFAULT 0.75,
  match_count int DEFAULT 5,
  filter_days int DEFAULT 90,
  exclude_event_id uuid DEFAULT NULL
)
RETURNS TABLE (
  id uuid,
  event_id uuid,
  headline text,
  summary text,
  tickers text[],
  sector text,
  category text,
  sentiment_score real,
  published_at timestamptz,
  similarity float
)
LANGUAGE plpgsql
AS $$
BEGIN
  RETURN QUERY
  SELECT
    ee.id,
    ee.event_id,
    re.headline,
    ee.summary,
    ee.tickers,
    ee.sector,
    ee.category,
    ee.sentiment_score,
    re.published_at,
    (1 - (ee.embedding <=> query_embedding))::float AS similarity
  FROM enriched_events ee
  JOIN raw_events re ON re.id = ee.event_id
  WHERE ee.embedding IS NOT NULL
    AND (exclude_event_id IS NULL OR ee.event_id != exclude_event_id)
    AND re.published_at >= (NOW() - (filter_days || ' days')::interval)
    AND (1 - (ee.embedding <=> query_embedding)) >= match_threshold
  ORDER BY ee.embedding <=> query_embedding
  LIMIT match_count;
END;
$$;

-- 5. Connections table (Step 4 & 5)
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

CREATE UNIQUE INDEX IF NOT EXISTS idx_connections_pair
  ON connections (LEAST(event_a_id, event_b_id), GREATEST(event_a_id, event_b_id));

CREATE INDEX IF NOT EXISTS idx_connections_confidence
  ON connections (confidence DESC);

CREATE INDEX IF NOT EXISTS idx_connections_created
  ON connections (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_connections_instruments
  ON connections USING GIN (instruments_affected);

-- 6. Outcomes table (Step 7 feedback loop)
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
