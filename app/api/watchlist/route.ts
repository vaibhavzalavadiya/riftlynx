import { allowOwner, unauthorized } from "@/lib/access";
import { NextRequest } from "next/server";
import { supabaseAdmin } from "@/lib/supabase";

export const dynamic = "force-dynamic";

// ── GET: Fetch user watchlist ──────────────────────────────────────────────

export async function GET(request: Request) {
  if (!allowOwner(request)) return unauthorized();
  try {
    const { data, error } = await supabaseAdmin
      .from("user_watchlist")
      .select("id, ticker, name, alert_threshold, sector, notes, added_at")
      .order("added_at", { ascending: true });

    // Some installations predate the optional alert and note columns.
    if (error?.code === "42703") {
      const basic = await supabaseAdmin.from("user_watchlist").select("ticker, name").order("ticker");
      if (basic.error) throw basic.error;
      return Response.json({ watchlist: basic.data });
    }

    if (error) {
      return Response.json({ error: error.message }, { status: 500 });
    }

    return Response.json({ watchlist: data || [] });
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}

// ── POST: Add ticker to watchlist ──────────────────────────────────────────

export async function POST(request: NextRequest) {
  if (!allowOwner(request)) return unauthorized();
  try {
    const body = await request.json();
    const { ticker, name, sector, alert_threshold, notes } = body;

    if (!ticker) {
      return Response.json({ error: "ticker is required" }, { status: 400 });
    }

    const { data, error } = await supabaseAdmin
      .from("user_watchlist")
      .upsert(
        {
          ticker: ticker.toUpperCase(),
          name: name || ticker.toUpperCase(),
          ...(sector !== undefined && { sector }),
          ...(alert_threshold !== undefined && { alert_threshold }),
          ...(notes !== undefined && { notes }),
        },
        { onConflict: "ticker" }
      )
      .select("ticker, name")
      .single();

    if (error) {
      return Response.json({ error: error.message }, { status: 500 });
    }

    return Response.json({ ok: true, item: data });
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}

// ── DELETE: Remove ticker from watchlist ────────────────────────────────────

export async function DELETE(request: NextRequest) {
  if (!allowOwner(request)) return unauthorized();
  try {
    const { searchParams } = new URL(request.url);
    const ticker = searchParams.get("ticker");

    if (!ticker) {
      return Response.json({ error: "ticker query param is required" }, { status: 400 });
    }

    const { error } = await supabaseAdmin
      .from("user_watchlist")
      .delete()
      .eq("ticker", ticker.toUpperCase());

    if (error) {
      return Response.json({ error: error.message }, { status: 500 });
    }

    return Response.json({ ok: true, removed: ticker.toUpperCase() });
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}
