import { useRef } from 'react';
import { ArrowDown, Download } from 'lucide-react';
import { MOTION_OK, gsap, useGSAP } from '../lib/gsap';

const SPECS = ['iPhone Fold ready', '27+ viewports', '4x master DPI', 'Zero-trust, local'] as const;

/** Solid-surface composition of three captured screens with a looping "shutter" cycle. */
function CaptureStage() {
  return (
    <div className="relative mx-auto aspect-[640/470] w-full max-w-[640px]" data-stage>
      {/* Desktop frame */}
      <div
        data-float="14"
        className="absolute left-0 top-0 h-[76%] w-[88%] border border-line-strong bg-surface"
      >
        <div className="flex h-7 items-center gap-1.5 border-b border-line bg-raised px-3">
          <span className="h-2 w-2 bg-signal" />
          <span className="h-2 w-2 bg-line-strong" />
          <span className="h-2 w-2 bg-line-strong" />
          <span className="ml-auto font-mono text-[9px] tracking-wider text-mute">DESKTOP 4K / 3840x2160</span>
        </div>
        <div className="grid h-[calc(100%-1.75rem)] grid-cols-[1.4fr_1fr] gap-3 p-4">
          <div className="space-y-2.5">
            <div className="h-4 w-3/5 bg-raised" />
            <div className="h-2 w-full bg-raised" />
            <div className="h-2 w-5/6 bg-raised" />
            <div className="mt-4 h-7 w-24 bg-signal" />
          </div>
          <div className="border border-line bg-raised" />
        </div>
        <div data-brackets className="pointer-events-none absolute inset-2" aria-hidden="true">
          <span className="absolute left-0 top-0 h-4 w-4 border-l-2 border-t-2 border-signal" />
          <span className="absolute right-0 top-0 h-4 w-4 border-r-2 border-t-2 border-signal" />
          <span className="absolute bottom-0 left-0 h-4 w-4 border-b-2 border-l-2 border-signal" />
          <span className="absolute bottom-0 right-0 h-4 w-4 border-b-2 border-r-2 border-signal" />
        </div>
        <div data-flash className="pointer-events-none absolute inset-0 bg-paper opacity-0" aria-hidden="true" />
      </div>

      {/* iPhone Fold unfolded frame */}
      <div
        data-float="26"
        className="absolute bottom-0 right-0 aspect-[13/14] w-[44%] border-2 border-signal bg-ink"
      >
        <div className="absolute inset-y-0 left-1/2 border-l border-dashed border-signal" aria-hidden="true" />
        <div className="grid h-full grid-cols-2 gap-2 p-3">
          <div className="space-y-2">
            <div className="h-2 w-3/4 bg-raised" />
            <div className="aspect-square border border-line bg-surface" />
            <div className="h-2 w-full bg-raised" />
          </div>
          <div className="space-y-2">
            <div className="h-2 w-2/3 bg-raised" />
            <div className="aspect-square border border-line bg-surface" />
            <div className="h-5 w-full bg-signal" />
          </div>
        </div>
        <span className="absolute -bottom-6 left-0 font-mono text-[9px] tracking-wider text-ink lg:text-mute">
          IPHONE FOLD 780x844 @3x
        </span>
      </div>

      {/* Phone frame */}
      <div
        data-float="38"
        className="absolute bottom-[8%] left-[-3%] aspect-[9/19.5] w-[15%] border border-paper bg-ink"
      >
        <div className="mx-auto mt-1.5 h-1 w-1/3 bg-line-strong" />
        <div className="m-1.5 mt-2 space-y-1.5">
          <div className="aspect-[4/3] border border-line bg-surface" />
          <div className="h-1.5 bg-raised" />
          <div className="h-1.5 w-2/3 bg-raised" />
          <div className="h-3 w-1/2 bg-signal" />
        </div>
      </div>

      {/* Shutter readout */}
      <div className="absolute -top-3 right-0 border border-line-strong bg-ink px-3 py-1.5 font-mono text-[10px] tracking-[0.14em] text-paper">
        CAPTURED <span data-count className="text-signal">01</span>/27
      </div>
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
        // Headline: masked line reveal.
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
          delay: 0.45,
        });
        gsap.from('[data-stage] > div', {
          y: 40,
          opacity: 0,
          duration: 0.9,
          ease: 'power3.out',
          stagger: 0.12,
          delay: 0.35,
        });

        // Shutter loop: brackets tighten, a short flash, the counter ticks.
        const counter = el.querySelector<HTMLElement>('[data-count]');
        let shots = 0;
        const loop = gsap.timeline({ repeat: -1, repeatDelay: 2.4, delay: 1.6 });
        loop
          .fromTo('[data-brackets]', { scale: 1.1, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.5, ease: 'power3.out' })
          .to('[data-flash]', { opacity: 0.85, duration: 0.06 })
          .to('[data-flash]', { opacity: 0, duration: 0.4, ease: 'power2.out' })
          .add(() => {
            shots = (shots % 27) + 1;
            if (counter) counter.textContent = String(shots).padStart(2, '0');
          }, '<')
          .to('[data-brackets]', { opacity: 0, duration: 0.3 }, '+=0.9');
      });

      // Pointer parallax on fine-pointer devices only.
      mm.add(`${MOTION_OK} and (hover: hover) and (pointer: fine)`, () => {
        const layers = gsap.utils.toArray<HTMLElement>('[data-float]');
        const movers = layers.map((layer) => ({
          x: gsap.quickTo(layer, 'x', { duration: 0.8, ease: 'power3.out' }),
          y: gsap.quickTo(layer, 'y', { duration: 0.8, ease: 'power3.out' }),
          depth: Number(layer.dataset.float ?? 0),
        }));
        const onMove = (e: PointerEvent) => {
          const nx = e.clientX / window.innerWidth - 0.5;
          const ny = e.clientY / window.innerHeight - 0.5;
          movers.forEach((m) => {
            m.x(-nx * m.depth);
            m.y(-ny * m.depth);
          });
        };
        el.addEventListener('pointermove', onMove);
        return () => el.removeEventListener('pointermove', onMove);
      });

      return () => mm.revert();
    },
    { scope: root },
  );

  return (
    <section id="top" ref={root} className="relative overflow-hidden bg-ink">
      {/* Solid signal-orange block, the poster-style anchor of the page (large screens) */}
      <div aria-hidden="true" className="absolute bottom-0 left-0 hidden h-[64%] w-[58%] bg-signal lg:block" />

      <div className="relative mx-auto max-w-[1440px] px-5 sm:px-8 lg:grid lg:min-h-[calc(100svh-4rem)] lg:grid-cols-[1.05fr_1fr] lg:gap-10">
        <div className="flex flex-col lg:justify-between">
          <div className="pt-8">
            <div className="flex items-center justify-between font-mono text-[11px] uppercase tracking-[0.16em] text-mute">
              <span>Open-source Windows app</span>
              <span>MIT / v1.0</span>
            </div>

            <h1 className="display mt-8 text-[clamp(3.4rem,10.5vw,10rem)] text-paper">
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

        <div className="-mx-5 bg-signal px-5 pb-14 pt-2 sm:-mx-8 sm:px-8 lg:mx-0 lg:self-center lg:bg-transparent lg:px-0 lg:py-0">
          <CaptureStage />
        </div>
      </div>
    </section>
  );
}

