-- ============================================================================
-- Riftlynx: Chat History Table
-- Stores conversational queries against the knowledge base
-- ============================================================================

CREATE TABLE IF NOT EXISTS chat_history (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  question          TEXT NOT NULL,
  answer            TEXT NOT NULL,
  context_event_ids UUID[],                -- IDs of events used as context
  context_count     INT DEFAULT 0,         -- Number of events used
  model             TEXT,                   -- LLM model used
  elapsed_ms        INT,                   -- Response time
  created_at        TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_chat_history_created
  ON chat_history (created_at DESC);
