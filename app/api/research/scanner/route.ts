import { fetchBars, TRACKED_SYMBOLS } from "@/lib/delta";
import { scanVolume, type Scan } from "@/lib/volume-scanner";
import { supabaseAdmin } from "@/lib/supabase";

async function storedRows(open: number) {
  // Keep the private worker table out of public production responses.
  if (process.env.NODE_ENV !== "development") return null;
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

export async function GET() {
  const now = Math.floor(Date.now() / 1000);
  const open = Math.floor(now / 14400) * 14400 - 14400;
  const headers = { "Cache-Control": "no-store" };
  const stored = await storedRows(open);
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
