import { brand } from "@/lib/brand";

export default function Loading() {
  return (
    <main role="status" className="boot">
      <span className="logo" />
      <span className="wordmark">{brand.name}</span> <small>Loading markets…</small>
      <span aria-hidden className="boot-progress" />
    </main>
  );
}
