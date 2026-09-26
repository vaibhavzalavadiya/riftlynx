-- ═══════════════════════════════════════════════════════════════════
-- Migration 015: Event Explanations Cache
-- Caches AI-generated "Why?" explanations for news events
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS event_explanations (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  event_id UUID NOT NULL UNIQUE REFERENCES raw_events(id) ON DELETE CASCADE,
  explanation TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Index for fast lookups
CREATE INDEX IF NOT EXISTS idx_event_explanations_event_id ON event_explanations(event_id);

-- Auto-expire old explanations (older than 7 days) to keep cache fresh
-- You can run this periodically or set up a cron
-- DELETE FROM event_explanations WHERE created_at < NOW() - INTERVAL '7 days';
