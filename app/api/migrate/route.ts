import { createClient } from "@supabase/supabase-js";

/**
 * Temporary migration endpoint — creates the raw_events table.
 * Uses raw SQL via supabase-js's `from('').select()` pattern won't work for DDL,
 * so we use the Supabase Management API's SQL endpoint instead.
 *
 * DELETE THIS ROUTE after migration is confirmed.
 */
export const dynamic = "force-dynamic";

export async function GET() {
  if (process.env.NODE_ENV !== "development") return new Response(null, { status: 404 });
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !key) {
    return Response.json(
      { error: "Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY" },
      { status: 500 }
    );
  }

  const supabase = createClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
    db: { schema: "public" },
  });

  // Step 1: Check if table already exists
  const { error: checkError } = await supabase
    .from("raw_events")
    .select("id")
    .limit(1);

  if (!checkError) {
    return Response.json({
      ok: true,
      message: "✅ Table 'raw_events' already exists. No migration needed.",
    });
  }

  // Step 2: Table doesn't exist — try to create it using the SQL API
  // The Supabase PostgREST SQL query endpoint
  const sqlStatements = [
    `CREATE TABLE IF NOT EXISTS raw_events (
      id            UUID DEFAULT gen_random_uuid() PRIMARY KEY,
      source        TEXT NOT NULL,
      category      TEXT NOT NULL,
      headline      TEXT NOT NULL,
      body          TEXT,
      url           TEXT,
      external_id   TEXT NOT NULL,
      meta          JSONB DEFAULT '{}'::jsonb,
      published_at  TIMESTAMPTZ NOT NULL,
      ingested_at   TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_raw_events_dedup ON raw_events (source, external_id);
    CREATE INDEX IF NOT EXISTS idx_raw_events_category ON raw_events (category);
    CREATE INDEX IF NOT EXISTS idx_raw_events_published ON raw_events (published_at DESC);`,
  ];

  // Try using the /sql endpoint (available in newer Supabase instances)
  for (const sql of sqlStatements) {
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
        // Verify table was created
        const { error: verifyError } = await supabase
          .from("raw_events")
          .select("id")
          .limit(1);

        if (!verifyError) {
          return Response.json({
            ok: true,
            message: "✅ Migration complete! Table 'raw_events' created successfully via /sql endpoint.",
          });
        }
      }
    } catch {
      // /sql endpoint not available, try next approach
    }
  }

  // Step 3: Try via pg-graphql if available
  try {
    const graphqlQuery = `
      mutation {
        executeRawSQL(query: ${JSON.stringify(sqlStatements[0])})
      }
    `;
    const gqlRes = await fetch(`${url}/graphql/v1`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${key}`,
        apikey: key,
      },
      body: JSON.stringify({ query: graphqlQuery }),
    });

    if (gqlRes.ok) {
      const { error: verifyError } = await supabase
        .from("raw_events")
        .select("id")
        .limit(1);

      if (!verifyError) {
        return Response.json({
          ok: true,
          message: "✅ Migration complete! Table 'raw_events' created via GraphQL.",
        });
      }
    }
  } catch {
    // GraphQL not available
  }

  // Step 4: All programmatic approaches failed — guide user
  return Response.json({
    ok: false,
    message:
      "❌ Could not create table programmatically. Please run the migration SQL manually.",
    instructions: [
      "1. Go to your Supabase dashboard → SQL Editor",
      "2. Paste the SQL from supabase/migrations/001_raw_events.sql",
      "3. Click 'Run'",
      "4. Come back and hit /api/migrate again to verify",
    ],
    dashboard_url: `https://supabase.com/dashboard/project/${url.split("//")[1]?.split(".")[0]}/sql/new`,
    sql: sqlStatements[0],
  });
}
