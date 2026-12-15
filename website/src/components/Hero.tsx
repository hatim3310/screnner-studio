import { useRef } from 'react';
import { ArrowDown, Download } from 'lucide-react';
import { MOTION_OK, gsap, useGSAP } from '../lib/gsap';
import { HeroSculpture } from './HeroSculpture';

const SPECS = ['iPhone Fold ready', '27+ viewports', '4x master DPI', 'Zero-trust, local'] as const;

export function Hero() {
  const root = useRef<HTMLElement>(null);

  useGSAP(
    () => {
      const el = root.current;
      if (!el) return;
      const mm = gsap.matchMedia();

      mm.add(MOTION_OK, () => {
        gsap.from('[data-wordmark]', {
          yPercent: 40,
          opacity: 0,
          duration: 1.05,
          ease: 'power4.out',
        });
        gsap.from('[data-hero-in]', {
          y: 22,
          opacity: 0,
          duration: 0.75,
          ease: 'power3.out',
          stagger: 0.09,
          delay: 0.25,
        });
      });

      return () => mm.revert();
    },
    { scope: root },
  );

  return (
    <section
      id="top"
      ref={root}
      className="draft-grid relative overflow-hidden border-b border-line bg-ink"
    >
      <div className="relative mx-auto flex min-h-[calc(100svh-4rem)] max-w-[1440px] flex-col justify-between px-5 pb-10 pt-6 sm:px-8">
        {/* Top micro-bar */}
        <div className="relative z-20 flex items-center justify-between font-mono text-[11px] uppercase tracking-[0.16em] text-mute">
          <span>Open-source Windows app</span>
          <span>MIT / v1.0</span>
        </div>

        {/* Centerpiece stage: massive edge-to-edge wordmark behind the live 3D sculpture */}
        <div className="relative my-4 flex flex-1 flex-col items-center justify-center py-6 sm:py-10">
          <h1
            data-wordmark
            className="display pointer-events-none relative z-0 select-none text-center text-[clamp(3.9rem,17.2vw,16.5rem)] leading-[0.82] tracking-[-0.055em] text-paper"
          >
            SCRENNER
          </h1>

          {/* Real-time 3D sculpted obsidian-and-orange centerpiece rising in front of the wordmark */}
          <div className="relative z-10 -mt-[12%] h-[280px] w-full max-w-[680px] sm:-mt-[10%] sm:h-[380px] lg:-mt-[9%] lg:h-[440px]">
            <HeroSculpture />
          </div>

          {/* Solid architectural CTA card anchored over the base of the sculpture */}
          <div
            data-hero-in
            className="relative z-20 -mt-14 w-full max-w-xl border border-line-strong bg-ink px-6 py-6 text-center sm:-mt-16 sm:px-8"
          >
            <p className="text-base font-medium leading-snug text-paper sm:text-lg">
              Capture any website or localhost app across{' '}
              <span className="font-bold text-signal">27+ responsive &amp; foldable screens</span> at up to 4x DPI —
              100% locally on Windows.
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
              <a href="#download" className="btn btn-signal">
                <Download className="h-4 w-4" aria-hidden="true" />
                Download for Windows
              </a>
              <a href="#devices" className="btn btn-ghost">
                Try the screen lab
                <ArrowDown className="h-4 w-4" aria-hidden="true" />
              </a>
            </div>
          </div>
        </div>

        {/* Bottom architectural spec strip */}
        <ul
          data-hero-in
          className="relative z-20 grid grid-cols-2 gap-3 border-t border-line pt-4 font-mono text-[11px] uppercase tracking-[0.12em] text-mute sm:grid-cols-4"
        >
          {SPECS.map((s) => (
            <li key={s} className="flex items-center gap-2">
              <span className="h-1.5 w-1.5 shrink-0 bg-signal" aria-hidden="true" />
              <span>{s}</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
