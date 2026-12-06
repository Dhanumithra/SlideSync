import { memo } from "react";

/**
 * Renders the active presentation slide inside the 16:9 stage.
 */
const SlideDeckStage = memo(function SlideDeckStage({ slide, slideIndex, totalSlides }) {
  if (!slide) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-slate-900 p-8 text-slate-400">
        No slides available.
      </div>
    );
  }

  return (
    <article
      aria-label={`Slide ${slideIndex + 1} of ${totalSlides}: ${slide.title}`}
      className="relative flex h-full w-full flex-col justify-between overflow-hidden bg-gradient-to-br from-slate-900 via-slate-950 to-slate-900 p-[clamp(1.5rem,4vw,3.75rem)] text-slate-100"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-emerald-500/10 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-24 -left-24 h-72 w-72 rounded-full bg-cyan-500/10 blur-3xl"
      />

      {/* Slide Tag */}
      <div className="relative z-10 flex items-center justify-between gap-4">
        {slide.tag ? (
          <span className="inline-flex items-center rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-[clamp(0.65rem,1.05vw,0.82rem)] font-medium tracking-wide text-emerald-300">
            {slide.tag}
          </span>
        ) : (
          <span />
        )}
        <span className="font-mono text-[clamp(0.7rem,1.05vw,0.85rem)] text-slate-500">
          {String(slideIndex + 1).padStart(2, "0")} / {String(totalSlides).padStart(2, "0")}
        </span>
      </div>

      {/* Main Content */}
      <div className="relative z-10 my-auto flex flex-col gap-[clamp(0.85rem,2.1vw,1.85rem)] py-2">
        <h2 className="text-[clamp(1.35rem,3.2vw,2.75rem)] font-bold leading-tight tracking-tight text-white">
          {slide.title}
        </h2>

        <div
          className={`grid gap-[clamp(0.85rem,2vw,1.85rem)] ${
            slide.code ? "lg:grid-cols-[1.15fr_1fr] items-start" : "grid-cols-1"
          }`}
        >
          {Array.isArray(slide.bullets) && slide.bullets.length > 0 && (
            <ul className="space-y-[clamp(0.5rem,1.2vw,1rem)] text-[clamp(0.82rem,1.5vw,1.18rem)] leading-relaxed text-slate-200">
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
              <pre
                role="region"
                aria-label="Code snippet"
                tabIndex={0}
                className="max-h-[clamp(8rem,22vw,18rem)] overflow-auto p-3.5 font-mono text-[clamp(0.64rem,1.05vw,0.85rem)] leading-relaxed text-emerald-200"
              >
                <code>{slide.code}</code>
              </pre>
            </figure>
          )}
        </div>
      </div>

      <div aria-hidden="true" className="h-1" />
    </article>
  );
});

export default SlideDeckStage;
