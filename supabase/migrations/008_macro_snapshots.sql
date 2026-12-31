-- ============================================================================
-- Riftlynx: Macro Snapshots Table
-- Tracks time-series macro-economic data (FRED, forex, global indices, etc.)
-- ============================================================================

CREATE TABLE IF NOT EXISTS macro_snapshots (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  indicator   TEXT NOT NULL,              -- 'FEDFUNDS', 'CPI', 'USDINR', 'SP500', etc.
  name        TEXT NOT NULL,              -- Human-readable name
  value       REAL NOT NULL,
  prev_value  REAL,
  change_pct  REAL,
  unit        TEXT,                       -- '%', 'USD', 'INR', 'index'
  period      TEXT NOT NULL,              -- '2026-09-12', '2026-09', '2026-Q3'
  source      TEXT NOT NULL,              -- 'fred', 'exchangerate', 'rss'
  category    TEXT NOT NULL DEFAULT 'macro', -- 'macro', 'forex', 'global_indices'
  updated_at  TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(indicator, period)
);

CREATE INDEX IF NOT EXISTS idx_macro_snapshots_indicator
  ON macro_snapshots (indicator);

CREATE INDEX IF NOT EXISTS idx_macro_snapshots_category
  ON macro_snapshots (category);

CREATE INDEX IF NOT EXISTS idx_macro_snapshots_updated
  ON macro_snapshots (updated_at DESC);
