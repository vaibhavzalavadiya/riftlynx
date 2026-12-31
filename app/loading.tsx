export default function Loading() {
  return (
    <main role="status" className="boot">
      <span className="logo" />
      Riftowl <small>Loading markets…</small>
      <span aria-hidden className="boot-progress" />
    </main>
  );
}
