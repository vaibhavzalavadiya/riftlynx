-- Step 3: Memory (pgvector embeddings for semantic search & connector)
-- Run this in Supabase SQL Editor

-- 1. Enable pgvector extension
CREATE EXTENSION IF NOT EXISTS vector;

-- 2. Add embedding column to enriched_events (1536 dimensions for text-embedding-3-small)
ALTER TABLE enriched_events
  ADD COLUMN IF NOT EXISTS embedding vector(1536);

-- 3. Create HNSW index for fast cosine distance similarity queries
CREATE INDEX IF NOT EXISTS idx_enriched_events_embedding
  ON enriched_events USING hnsw (embedding vector_cosine_ops);

-- 4. Create similarity search function (cosine similarity, top-k, over past N days)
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
