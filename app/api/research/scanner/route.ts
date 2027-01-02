import { allowOwner } from "@/lib/access";
import { fetchBars, TRACKED_SYMBOLS } from "@/lib/delta";
import { scanVolume, type Scan } from "@/lib/volume-scanner";
import { supabaseAdmin } from "@/lib/supabase";

async function storedRows(open: number) {
  try {
    const { data } = await supabaseAdmin
      .from("delta_volume_scans")
      .select(
        "symbol,spike_open,volume,mean_volume,spike_high,spike_low,status,direction,confirmation_close,confirmation_price,checked_at",
      )
      .eq("spike_open", open)
      .limit(1000);
    return data;
  } catch {
    return null;
  }
}

export async function GET(request: Request) {
  const now = Math.floor(Date.now() / 1000);
  const open = Math.floor(now / 14400) * 14400 - 14400;
  const headers = { "Cache-Control": "private, no-store", Vary: "Cookie" };
  const stored = allowOwner(request) ? await storedRows(open) : null;
  if (stored?.length) return Response.json({ rows: stored, source: "worker", errors: [] }, { headers });
  const rows: Scan[] = [];
  const report = await scanVolume(
    TRACKED_SYMBOLS,
    {
      recent: async () => [],
      save: async (scans) => {
        rows.push(...scans);
      },
    },
    fetchBars,
    now,
  );
  return Response.json({ rows, source: "preview", errors: report.errors.map((e) => e.symbol) }, { headers, status: rows.length ? 200 : 502 });
}
