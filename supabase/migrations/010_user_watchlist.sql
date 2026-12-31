-- ============================================================================
-- Riftlynx: User Watchlist Table
-- Configurable personal watchlist with alert thresholds
-- ============================================================================

CREATE TABLE IF NOT EXISTS user_watchlist (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ticker            TEXT NOT NULL UNIQUE,
  name              TEXT,
  alert_threshold   REAL DEFAULT 3.0,       -- % change to flag as significant
  sector            TEXT,                    -- 'crypto', 'macro', 'equities', etc.
  notes             TEXT,
  added_at          TIMESTAMPTZ DEFAULT NOW()
);

-- Seed with default watchlist
INSERT INTO user_watchlist (ticker, name, sector) VALUES
  ('GOLD', 'Gold Spot', 'precious_metals'),
  ('SILVER', 'Silver Spot', 'precious_metals'),
  ('WTI', 'WTI Crude Oil', 'energy'),
  ('BRENT', 'Brent Crude Oil', 'energy'),
  ('NG', 'Natural Gas', 'energy'),
  ('NIFTY', 'Nifty 50', 'equities'),
  ('SENSEX', 'BSE Sensex', 'equities'),
  ('BTC', 'Bitcoin', 'crypto'),
  ('ETH', 'Ethereum', 'crypto'),
  ('SOL', 'Solana', 'crypto'),
  ('DXY', 'US Dollar Index', 'macro'),
  ('VIX', 'CBOE Volatility Index', 'macro'),
  ('SPX', 'S&P 500', 'global_indices'),
  ('USDINR', 'USD/INR', 'forex')
ON CONFLICT (ticker) DO NOTHING;
