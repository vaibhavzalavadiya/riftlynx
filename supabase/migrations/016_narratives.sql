-- ═══════════════════════════════════════════════════════════════════
-- Migration 016: Narratives
-- Tracks evolving narratives across multiple market events
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS narratives (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  sector TEXT NOT NULL,
  status TEXT DEFAULT 'active' CHECK (status IN ('active', 'dormant', 'resolved')),
  event_ids UUID[] DEFAULT '{}',
  tickers TEXT[] DEFAULT '{}',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (title)
);

CREATE INDEX IF NOT EXISTS idx_narratives_status ON narratives(status);
CREATE INDEX IF NOT EXISTS idx_narratives_updated_at ON narratives(updated_at DESC);
