export default function Loading() {
  return (
    <main className="mx-auto w-full max-w-7xl px-6 py-16">
      <p role="status" className="mb-8 text-sm text-teal-300">
        Aligning closed market candles…
      </p>
      <div
        aria-hidden
        className="grid grid-cols-2 gap-3 motion-safe:animate-pulse md:grid-cols-3 lg:grid-cols-6"
      >
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="h-32 rounded-xl bg-slate-900" />
        ))}
        <div className="col-span-full h-96 rounded-xl bg-slate-900" />
      </div>
    </main>
  );
}
