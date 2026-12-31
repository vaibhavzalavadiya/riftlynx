import { redirect } from "next/navigation";

export default async function Research({
  searchParams,
}: {
  searchParams: Promise<{ interval?: string; asset?: string }>;
}) {
  const { asset, interval } = await searchParams;
  redirect(
    "/?" + new URLSearchParams({ view: "markets", asset: asset ?? "BTC", interval: interval ?? "15m" }),
  );
}
