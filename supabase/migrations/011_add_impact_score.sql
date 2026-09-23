-- Migration to add impact_score to enriched_events
ALTER TABLE enriched_events ADD COLUMN IF NOT EXISTS impact_score INTEGER NOT NULL DEFAULT 1;

-- Index for filtering by high impact
CREATE INDEX IF NOT EXISTS idx_enriched_events_impact_score ON enriched_events (impact_score);
