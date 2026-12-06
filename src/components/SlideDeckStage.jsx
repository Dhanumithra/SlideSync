/**
 * Renders the active presentation slide inside the 16:9 Laptop stage.
 * Uses fluid clamp() typography so content scales gracefully from compact
 * split windows to 4K fullscreen projectors without clipping.
 */
export default function SlideDeckStage({ slide, slideIndex, totalSlides }) {
  if (!slide) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-slate-900 p-8 text-slate-400">
        No slides loaded.
      </div>
    );
  }

  return (
    <article
      aria-label={`Slide ${slideIndex + 1} of ${totalSlides}: ${slide.title}`}
      className="relative flex h-full w-full flex-col justify-between overflow-hidden bg-gradient-to-br from-slate-900 via-slate-950 to-slate-900 p-[clamp(1.25rem,3.5vw,3.5rem)] text-slate-100"
    >
      {/* Subtle decorative studio glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-emerald-500/10 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-24 -left-24 h-72 w-72 rounded-full bg-cyan-500/10 blur-3xl"
      />

      {/* Header row */}
      <div className="relative z-10 flex items-center justify-between gap-4">
        <span className="inline-flex items-center rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-[clamp(0.65rem,1.1vw,0.85rem)] font-medium tracking-wide text-emerald-300">
          {slide.tag || `Slide ${slideIndex + 1}`}
        </span>
        <span className="font-mono text-[clamp(0.7rem,1.1vw,0.875rem)] text-slate-400">
          {String(slideIndex + 1).padStart(2, "0")} / {String(totalSlides).padStart(2, "0")}
        </span>
      </div>

      {/* Main slide body */}
      <div className="relative z-10 my-auto flex flex-col gap-[clamp(0.75rem,2vw,1.75rem)] py-2">
        <h2 className="text-[clamp(1.25rem,3.1vw,2.65rem)] font-bold leading-tight tracking-tight text-white">
          {slide.title}
        </h2>

        <div
          className={`grid gap-[clamp(0.75rem,2vw,1.75rem)] ${
            slide.code ? "lg:grid-cols-[1.15fr_1fr] items-start" : "grid-cols-1"
          }`}
        >
          {Array.isArray(slide.bullets) && slide.bullets.length > 0 && (
            <ul className="space-y-[clamp(0.45rem,1.1vw,0.9rem)] text-[clamp(0.78rem,1.45vw,1.15rem)] leading-relaxed text-slate-200">
              {slide.bullets.map((bullet, i) => (
                <li key={i} className="flex items-start gap-3">
                  <span
                    aria-hidden="true"
                    className="mt-[0.45em] h-2 w-2 shrink-0 rounded-full bg-emerald-400"
                  />
                  <span>{bullet}</span>
                </li>
              ))}
            </ul>
          )}

          {slide.code && (
            <figure className="min-w-0 rounded-xl border border-slate-700/80 bg-slate-950/90 shadow-inner">
              <figcaption className="flex items-center justify-between border-b border-slate-800 px-3 py-1.5 text-[clamp(0.62rem,0.95vw,0.75rem)] font-mono text-slate-400">
                <span>Implementation</span>
                <span aria-hidden="true" className="flex gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-slate-700" />
                  <span className="h-2 w-2 rounded-full bg-slate-700" />
                  <span className="h-2 w-2 rounded-full bg-slate-700" />
                </span>
              </figcaption>
              <pre
                role="region"
                aria-label="Slide code example"
                tabIndex={0}
                className="max-h-[clamp(8rem,22vw,18rem)] overflow-auto p-3 font-mono text-[clamp(0.62rem,1.05vw,0.84rem)] leading-relaxed text-emerald-200"
              >
                <code>{slide.code}</code>
              </pre>
            </figure>
          )}
        </div>
      </div>

      {/* Subtle footer bar */}
      <div className="relative z-10 flex items-center justify-between border-t border-slate-800/80 pt-2.5 text-[clamp(0.62rem,0.95vw,0.78rem)] text-slate-500">
        <span>DeckSync · TabCast &amp; SyncBoard</span>
        <span>Speaker notes stay private on controller</span>
      </div>
    </article>
  );
}
