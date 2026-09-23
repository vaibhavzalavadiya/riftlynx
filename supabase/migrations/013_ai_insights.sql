-- Migration to add ai_insights table
CREATE TABLE IF NOT EXISTS ai_insights (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  content TEXT NOT NULL,
  type VARCHAR(50) NOT NULL, -- e.g., 'pattern', 'warning', 'opportunity'
  is_active BOOLEAN DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  expires_at TIMESTAMPTZ DEFAULT NOW() + INTERVAL '1 day'
);

-- Index for querying active insights
CREATE INDEX IF NOT EXISTS idx_ai_insights_active ON ai_insights (is_active, expires_at);
