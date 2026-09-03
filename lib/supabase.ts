import { createClient, SupabaseClient } from "@supabase/supabase-js";

let _supabaseAdmin: SupabaseClient | null = null;

/**
 * Server-side Supabase client for backend operations (ingestion, cron jobs).
 * Uses the service-role key — never expose this on the client side.
 * Lazily initialized so Next.js build-time page collection on Vercel
 * doesn't throw when environment variables are missing during static analysis.
 */
export function getSupabaseAdmin(): SupabaseClient {
  if (_supabaseAdmin) return _supabaseAdmin;

  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !key) {
    throw new Error(
      "Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY environment variables. " +
        "Ensure SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are configured in your Vercel Project Settings or .env.local file."
    );
  }

  _supabaseAdmin = createClient(url, key, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });

  return _supabaseAdmin;
}

// Lazy Proxy singleton — reused across requests in the same server instance
// without triggering initialization during module evaluation / build time.
export const supabaseAdmin = new Proxy({} as SupabaseClient, {
  get(_target, prop, receiver) {
    const client = getSupabaseAdmin();
    const value = Reflect.get(client, prop, receiver);
    return typeof value === "function" ? value.bind(client) : value;
  },
});

