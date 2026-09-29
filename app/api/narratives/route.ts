import { NextRequest } from "next/server";
import { supabaseAdmin } from "@/lib/supabase";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

export async function GET(request: NextRequest) {
  try {
    const { data: narratives, error } = await supabaseAdmin
      .from("narratives")
      .select("*")
      .order("updated_at", { ascending: false })
      .limit(50);

    if (error) throw error;

    return Response.json({ ok: true, narratives });
  } catch (err) {
    console.error("[api/narratives] Error fetching narratives:", err);
    return Response.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}
