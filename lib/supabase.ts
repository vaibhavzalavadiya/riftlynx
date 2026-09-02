import { createClient } from "@supabase/supabase-js";

/**
 * Server-side Supabase client for backend operations (ingestion, cron jobs).
 * Uses the service-role key — never expose this on the client side.
 */
function getSupabaseAdmin() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !key) {
    throw new Error(
      "Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY environment variables. " +
        "Copy .env.local.example to .env.local and fill in your Supabase credentials."
    );
  }

  return createClient(url, key, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

// Singleton — reused across requests in the same server instance
export const supabaseAdmin = getSupabaseAdmin();
