/**
 * Quick migration runner — executes the 001_raw_events.sql migration
 * against Supabase using the PostgREST SQL endpoint.
 *
 * Usage: node scripts/run-migration.mjs
 */

import { readFileSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));

// Read .env.local manually (no dotenv dependency)
const envPath = resolve(__dirname, "..", ".env.local");
const envContent = readFileSync(envPath, "utf-8");
const env = {};
for (const line of envContent.split("\n")) {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith("#")) continue;
  const eqIdx = trimmed.indexOf("=");
  if (eqIdx === -1) continue;
  env[trimmed.slice(0, eqIdx).trim()] = trimmed.slice(eqIdx + 1).trim();
}

const SUPABASE_URL = env.SUPABASE_URL;
const SERVICE_KEY = env.SUPABASE_SERVICE_ROLE_KEY;

if (!SUPABASE_URL || !SERVICE_KEY) {
  console.error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env.local");
  process.exit(1);
}

// Read migration SQL
const sqlPath = resolve(__dirname, "..", "supabase", "migrations", "001_raw_events.sql");
const sql = readFileSync(sqlPath, "utf-8");

console.log("Running migration against:", SUPABASE_URL);
console.log("SQL preview:", sql.slice(0, 100) + "...\n");

// Execute via Supabase's pg-meta SQL endpoint
const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/`, {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    apikey: SERVICE_KEY,
    Authorization: `Bearer ${SERVICE_KEY}`,
  },
  body: JSON.stringify({}),
});

// The rpc endpoint won't work for DDL. Let's try the direct query approach.
// We'll use Supabase's internal query endpoint instead.
const queryRes = await fetch(`${SUPABASE_URL}/pg/query`, {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    "x-connection-encrypted": SERVICE_KEY,
    Authorization: `Bearer ${SERVICE_KEY}`,
  },
  body: JSON.stringify({ query: sql }),
});

if (queryRes.ok) {
  const data = await queryRes.json();
  console.log("Migration succeeded:", JSON.stringify(data, null, 2));
} else {
  console.log("pg/query endpoint returned:", queryRes.status);
  console.log("Trying alternative approach...\n");

  // Alternative: check if table already exists by querying it
  const checkRes = await fetch(`${SUPABASE_URL}/rest/v1/raw_events?select=id&limit=1`, {
    headers: {
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${SERVICE_KEY}`,
    },
  });

  if (checkRes.ok) {
    console.log("✅ Table 'raw_events' already exists! Migration may have been run previously.");
  } else {
    const errText = await checkRes.text();
    console.log("❌ Table does not exist yet. Status:", checkRes.status);
    console.log("Response:", errText);
    console.log("\n📋 Please run the migration SQL manually:");
    console.log("   1. Go to https://supabase.com/dashboard/project/wzciloflrzjpcvhrhawu/sql/new");
    console.log("   2. Paste the contents of supabase/migrations/001_raw_events.sql");
    console.log("   3. Click 'Run'");
  }
}
