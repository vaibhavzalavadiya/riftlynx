import { collectDelta, type ResearchStore } from "@/lib/delta";
import { supabaseAdmin } from "@/lib/supabase";

const store: ResearchStore = {
  async previous(since) {
    const { data, error } = await supabaseAdmin.from("delta_crypto_monitor")
      .select("symbol").eq("tier", "promoted").gte("observed_at", since);
    if (error) throw new Error(error.message);
    return data.map(row => row.symbol);
  },
  async monitor(rows) {
    const { error } = await supabaseAdmin.from("delta_crypto_monitor").upsert(rows);
    if (error) throw new Error(error.message);
  },
  async pages(symbols, start) {
    if (!symbols.length) return [];
    const { data, error } = await supabaseAdmin.from("delta_history_pages")
      .select("*").in("symbol", symbols).gte("page_start", start);
    if (error) throw new Error(error.message);
    return data;
  },
  async checkpoint(page) {
    const { error } = await supabaseAdmin.from("delta_history_pages").upsert(page);
    if (error) throw new Error(error.message);
  },
  async closed(series, start, end) {
    const { data, error } = await supabaseAdmin.from("delta_candles")
      .select("open_time").match({ ...series, is_closed: true })
      .gte("open_time", start).lt("open_time", end);
    if (error) throw new Error(error.message);
    return data.map(row => Number(row.open_time));
  },
  async save(rows) {
    const { error } = await supabaseAdmin.from("delta_candles")
      .upsert(rows, { onConflict: "symbol,resolution,open_time" });
    if (error) throw new Error(error.message);
  },
};

export async function POST(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const report = await collectDelta(store);
    return Response.json(report, { status: report.results.length ? 200 : 502 });
  } catch (err) {
    console.error("Delta collection failed", err);
    return Response.json({ ok: false, error: "Delta collection failed" }, { status: 502 });
  }
}
