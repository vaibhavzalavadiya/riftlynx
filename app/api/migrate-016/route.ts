import { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  if (process.env.NODE_ENV !== "development") return new Response(null, { status: 404 });
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !key) {
    return Response.json({ error: "Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY" }, { status: 500 });
  }

  const sql = `
CREATE TABLE IF NOT EXISTS narratives (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  sector TEXT NOT NULL,
  status TEXT DEFAULT 'active' CHECK (status IN ('active', 'dormant', 'resolved')),
  event_ids UUID[] DEFAULT '{}',
  tickers TEXT[] DEFAULT '{}',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (title)
);

CREATE INDEX IF NOT EXISTS idx_narratives_status ON narratives(status);
CREATE INDEX IF NOT EXISTS idx_narratives_updated_at ON narratives(updated_at DESC);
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
      return Response.json({ ok: true, message: "Migration 016 applied successfully!" });
    } else {
      const errText = await res.text();
      return Response.json({ ok: false, message: "Failed via /sql", error: errText }, { status: 500 });
    }
  } catch (err) {
    return Response.json({ ok: false, error: String(err) }, { status: 500 });
  }
}
