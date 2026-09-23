-- Migration to add price prediction columns to connections table
ALTER TABLE connections 
ADD COLUMN IF NOT EXISTS predicted_direction VARCHAR(20), -- 'bullish', 'bearish', 'neutral'
ADD COLUMN IF NOT EXISTS predicted_timeframe VARCHAR(50); -- e.g., '1-3 days', '1 week'
