import { useRef } from 'react';
import { ArrowDown, Download } from 'lucide-react';
import { MOTION_OK, gsap, useGSAP } from '../lib/gsap';

const SPECS = ['iPhone Fold ready', '27+ viewports', '4x master DPI', 'Zero-trust, local'] as const;

/** Static editorial photography diptych — real studio hardware visuals, zero fake UI or flash. */
function HeroGallery() {
  return (
    <div className="mx-auto grid w-full max-w-[660px] grid-cols-1 gap-4 sm:grid-cols-[1.35fr_1fr] sm:items-end" data-stage>
      <figure className="overflow-hidden border border-line-strong bg-surface">
        <img
          src="./hero-studio.jpg"
          alt="Space-black anodized aluminum laptop and prime camera lens on a dark slate studio plinth under warm signal orange lighting"
          decoding="async"
          fetchPriority="high"
          className="block aspect-[4/3] w-full object-cover"
        />
        <figcaption className="flex items-center justify-between border-t border-line bg-ink px-3.5 py-2 font-mono text-[10px] uppercase tracking-[0.14em] text-mute">
          <span>Desktop &amp; 4K Studio</span>
          <span className="text-signal">Up to 4x DPI</span>
        </figcaption>
      </figure>

      <figure className="overflow-hidden border border-line-strong bg-surface">
        <img
          src="./hero-fold-photo.jpg"
          alt="Matte-black foldable smartphone standing unfolded on an obsidian stone pedestal illuminated by signal orange rim lighting"
          decoding="async"
          fetchPriority="high"
          className="block aspect-[3/4] w-full object-cover"
        />
        <figcaption className="flex items-center justify-between border-t border-line bg-ink px-3.5 py-2 font-mono text-[10px] uppercase tracking-[0.14em] text-mute">
          <span>Foldable Ready</span>
          <span className="text-signal">iPhone Fold</span>
        </figcaption>
      </figure>
    </div>
  );
}

export function Hero() {
  const root = useRef<HTMLElement>(null);

  useGSAP(
    () => {
      const el = root.current;
      if (!el) return;
      const mm = gsap.matchMedia();

      mm.add(MOTION_OK, () => {
        gsap.from('[data-line] > span', {
          yPercent: 115,
          duration: 1,
          ease: 'power4.out',
          stagger: 0.12,
        });
        gsap.from('[data-hero-in]', {
          y: 24,
          opacity: 0,
          duration: 0.8,
          ease: 'power3.out',
          stagger: 0.08,
          delay: 0.4,
        });
        gsap.from('[data-stage] > figure', {
          y: 28,
          opacity: 0,
          duration: 0.85,
          ease: 'power3.out',
          stagger: 0.14,
          delay: 0.3,
        });
      });

      return () => mm.revert();
    },
    { scope: root },
  );

  return (
    <section id="top" ref={root} className="relative overflow-hidden bg-ink">
      {/* Solid signal-orange architectural anchor on large screens */}
      <div aria-hidden="true" className="absolute bottom-0 left-0 hidden h-[64%] w-[56%] bg-signal lg:block" />

      <div className="relative mx-auto max-w-[1440px] px-5 sm:px-8 lg:grid lg:min-h-[calc(100svh-4rem)] lg:grid-cols-[1fr_1.05fr] lg:gap-10">
        <div className="flex flex-col lg:justify-between">
          <div className="pt-8">
            <div className="flex items-center justify-between font-mono text-[11px] uppercase tracking-[0.16em] text-mute">
              <span>Open-source Windows app</span>
              <span>MIT / v1.0</span>
            </div>

            <h1 className="display mt-8 text-[clamp(3.4rem,10vw,9.5rem)] text-paper">
              <span data-line className="block overflow-hidden pb-[0.06em]">
                <span className="block">Capture</span>
              </span>
              <span data-line className="block overflow-hidden pb-[0.06em]">
                <span className="block">Every</span>
              </span>
              <span data-line className="block overflow-hidden pb-[0.06em]">
                <span className="block">Screen.</span>
              </span>
            </h1>
          </div>

          <div className="-mx-5 mt-10 bg-signal px-5 py-10 text-ink sm:-mx-8 sm:px-8 lg:mx-0 lg:bg-transparent lg:px-0 lg:py-0 lg:pb-14">
            <p data-hero-in className="max-w-md text-lg font-medium leading-snug sm:text-xl">
              Paste a link or a localhost address. Pick any screen, from a 320px phone to iPhone Fold to 4K. Get
              razor-sharp screenshots at up to 4x DPI, without leaving your PC.
            </p>
            <div data-hero-in className="mt-7 flex flex-wrap gap-3">
              <a href="#download" className="btn btn-ink">
                <Download className="h-4 w-4" aria-hidden="true" />
                Download for Windows
              </a>
              <a href="#devices" className="btn border-ink text-ink hover:bg-ink hover:text-paper">
                Try the screen lab
                <ArrowDown className="h-4 w-4" aria-hidden="true" />
              </a>
            </div>
            <ul data-hero-in className="mt-9 grid max-w-md grid-cols-2 gap-x-6 gap-y-2 font-mono text-xs uppercase tracking-[0.1em]">
              {SPECS.map((s) => (
                <li key={s} className="border-t border-ink pt-2">
                  {s}
                </li>
              ))}
            </ul>
          </div>
        </div>

        <div className="-mx-5 bg-signal px-5 pb-14 pt-2 sm:-mx-8 sm:px-8 lg:mx-0 lg:self-center lg:bg-transparent lg:px-0 lg:py-10">
          <HeroGallery />
        </div>
      </div>
    </section>
  );
}
