import { supabaseAdmin } from "@/lib/supabase";

/**
 * One-time migration endpoint for crypto_snapshots table.
 * Hit GET /api/migrate-crypto once, then delete this file.
 */
export const dynamic = "force-dynamic";

export async function GET() {
  if (process.env.NODE_ENV !== "development") return new Response(null, { status: 404 });
  // Check if table already exists by trying to query it
  const { error: checkError } = await supabaseAdmin
    .from("crypto_snapshots")
    .select("symbol")
    .limit(1);

  if (!checkError) {
    return Response.json({
      ok: true,
      message: "✅ Table 'crypto_snapshots' already exists. No migration needed.",
    });
  }

  // Table doesn't exist — try to create via the /sql endpoint
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !key) {
    return Response.json(
      { error: "Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY" },
      { status: 500 }
    );
  }

  const sql = `
    CREATE TABLE IF NOT EXISTS crypto_snapshots (
      symbol          TEXT PRIMARY KEY,
      mark_price      DOUBLE PRECISION NOT NULL,
      spot_price      DOUBLE PRECISION,
      volume          DOUBLE PRECISION NOT NULL DEFAULT 0,
      turnover_usd    DOUBLE PRECISION NOT NULL DEFAULT 0,
      oi_usd          DOUBLE PRECISION NOT NULL DEFAULT 0,
      funding_rate    DOUBLE PRECISION,
      change_24h      DOUBLE PRECISION DEFAULT 0,
      high_24h        DOUBLE PRECISION,
      low_24h         DOUBLE PRECISION,
      best_bid        TEXT,
      best_ask        TEXT,
      updated_at      TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_crypto_snapshots_updated ON crypto_snapshots (updated_at);
  `;

  try {
    const res = await fetch(`${url}/sql`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${key}`,
        apikey: key,
      },
      body: JSON.stringify({ query: sql }),
    });

    if (res.ok) {
      // Verify it worked
      const { error: verifyError } = await supabaseAdmin
        .from("crypto_snapshots")
        .select("symbol")
        .limit(1);

      if (!verifyError) {
        return Response.json({
          ok: true,
          message: "✅ Migration complete! Table 'crypto_snapshots' created.",
        });
      }
    }
  } catch {
    // /sql endpoint may not be available
  }

  // Fallback: manual instructions
  return Response.json({
    ok: false,
    message: "❌ Could not create table programmatically. Please run the SQL manually.",
    instructions: [
      "1. Go to your Supabase dashboard → SQL Editor",
      "2. Paste the SQL from supabase/migrations/006_crypto_snapshots.sql",
      "3. Click 'Run'",
      "4. Come back and hit /api/migrate-crypto again to verify",
    ],
    sql,
  });
}
