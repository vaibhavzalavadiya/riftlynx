import { allowOwner, allowJob, unauthorized } from "@/lib/access";
import { measurements } from "@/lib/measurements";
import { freshFlow, outlook, supported } from "@/lib/market-intelligence";
import { propose, track, type Prediction } from "@/lib/paper";
import { supabaseAdmin } from "@/lib/supabase";

const headers = {"Cache-Control":"private, no-store"};
async function run(request: Request, record: boolean) {
  const symbol = new URL(request.url).searchParams.get("symbol");
  if (!supported(symbol)) return Response.json({error:"Unsupported asset"},{status:400,headers});
  const file = symbol+".json";
  const start = Date.now();
  const {market,trends,closes} = await measurements(symbol,start,record);
  const at = Date.now();
  const flow = freshFlow(market,at);
  const tape = flow?.trades;
  const count = tape && at-tape.at <= 30000 ? tape.count : 0;
  const ready = flow && at-flow.position.at <= 30000 && flow.depth && at-flow.depth.at <= 30000;
  const setup = propose(at,ready ? flow.position.mark : 0,outlook(trends,tape?.buyPct),count);
  const snapshot = {at,...setup,trends,mark:market.position?.at,book:market.depth?.at,
    trade:market.tape?.at,buy:tape?.buyPct,count};
  if (!record && !allowOwner(request)) return Response.json({...snapshot,locked:true},{headers});
  const bucket = supabaseAdmin.storage.from("riftlynx-paper");
  const history = await bucket.download(file);
  if (!history.data) return Response.json({...snapshot,rows:null},{status:record?503:200,headers});
  const old: Prediction[] = JSON.parse(await history.data.text());
  const rows = track(old,record ? setup.prediction : null,closes,at);
  if (record && JSON.stringify(old)!==JSON.stringify(rows)) {
    const {error} = await bucket.update(file,JSON.stringify(rows),{contentType:"application/json",cacheControl:"0"});
    if (error) return Response.json({error:"Tracking write failed"},{status:503,headers});
  }
  return Response.json(record ? {at,reason:setup.reason,saved:rows.length} : {...snapshot,rows},{headers});
}
export function GET(request:Request) { return run(request,false); }
export function POST(request:Request) {
  if (!allowJob(request)) return unauthorized();
  return run(request,true);
}
