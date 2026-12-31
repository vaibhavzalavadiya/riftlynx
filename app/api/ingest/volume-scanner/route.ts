import { deltaPublic, fetchBars, rankCrypto, type Ticker } from "@/lib/delta";
import { scanVolume } from "@/lib/volume-scanner";
import { supabaseAdmin } from "@/lib/supabase";

export async function POST(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const tickers = await deltaPublic<Ticker>("/v2/tickers", { contract_types: "perpetual_futures" });
    const now = Math.floor(Date.now() / 1000);
    const symbols = rankCrypto(tickers, [], now).map(row => row.symbol);
    const report = await scanVolume(symbols, {
      async recent(open) {
        const { data, error } = await supabaseAdmin.from("delta_volume_scans")
          .select("*").or(`spike_open.eq.${open},status.eq.pending`);
        if (error) throw new Error(error.message);
        return data;
      },
      async save(rows) {
        const { error } = await supabaseAdmin.from("delta_volume_scans")
          .upsert(rows, { onConflict: "symbol,spike_open" });
        if (error) throw new Error(error.message);
      },
    }, fetchBars, now);
    return Response.json(report, { status: report.universe ? 200 : 502 });
  } catch (err) {
    console.error("Volume scan failed", err);
    return Response.json({ ok: false, error: "Volume scan failed" }, { status: 502 });
  }
}
