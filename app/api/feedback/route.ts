import { allowOwner, unauthorized } from "@/lib/access";
import { NextRequest } from "next/server";
import { supabaseAdmin } from "@/lib/supabase";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  if (!allowOwner(request)) return unauthorized();
  try {
    const body = await request.json();
    const { connection_id, acted_on, outcome, notes, pnl_percent } = body;

    if (!connection_id) {
      return Response.json(
        { error: "connection_id is required" },
        { status: 400 }
      );
    }

    const { data, error } = await supabaseAdmin
      .from("outcomes")
      .upsert(
        {
          connection_id,
          acted_on: Boolean(acted_on),
          outcome: outcome || "no_action",
          notes: notes || null,
          pnl_percent: pnl_percent ? parseFloat(pnl_percent) : null,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "connection_id" }
      )
      .select()
      .single();

    if (error) {
      return Response.json({ error: error.message }, { status: 500 });
    }

    return Response.json({ ok: true, outcome: data });
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}
