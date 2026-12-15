import { useRef } from 'react';
import { MOTION_OK, gsap, useGSAP } from '../lib/gsap';

const STEPS = [
  {
    n: '01',
    title: 'Paste any link',
    text: 'A public website, or your local dev server once Localhost Mode is on. No account, no setup.',
  },
  {
    n: '02',
    title: 'Pick your screens',
    text: 'Tap one device, a handful of breakpoints, or a one-click pack. Foldables included.',
  },
  {
    n: '03',
    title: 'Capture and export',
    text: 'Viewport, full page, one section or a free crop. Download files or a ZIP with a manifest.',
  },
] as const;

function PanelUrl() {
  return (
    <div className="w-full max-w-md border border-line-strong bg-surface">
      <div className="border-b border-line bg-raised px-4 py-2 font-mono text-[10px] uppercase tracking-[0.14em] text-mute">
        Target
      </div>
      <div className="space-y-4 p-5">
        <div className="flex items-center gap-3 border border-line-strong bg-ink px-4 py-3 font-mono text-sm">
          <span className="text-signal">https://</span>
          <span>your-site.com</span>
          <span className="ml-auto h-4 w-px bg-paper" aria-hidden="true" />
        </div>
        <div className="flex items-center justify-between border border-line px-4 py-3 text-sm">
          <span className="text-mute">Localhost Mode</span>
          <span className="font-mono text-xs text-mute">OFF</span>
        </div>
        <div className="bg-signal py-3 text-center text-sm font-bold text-ink">Capture</div>
      </div>
    </div>
  );
}

function PanelScreens() {
  const cards = [
    { n: 'iPhone Fold', s: '780x844', hot: true },
    { n: 'iPhone 16', s: '393x852' },
    { n: 'iPad Pro', s: '1024x1366' },
    { n: 'MacBook Air', s: '1280x800' },
    { n: 'Desktop FHD', s: '1920x1080' },
    { n: 'Desktop 4K', s: '3840x2160' },
  ] as const;
  return (
    <div className="grid w-full max-w-md grid-cols-3 gap-px border border-line-strong bg-line-strong">
      {cards.map((c) => (
        <div
          key={c.n}
          className={`bg-surface p-4 ${'hot' in c ? 'outline outline-2 -outline-offset-2 outline-signal' : ''}`}
        >
          <div className="mb-3 aspect-[4/3] border border-line bg-raised" />
          <p className="text-xs font-bold">{c.n}</p>
          <p className="font-mono text-[10px] text-mute">{c.s}</p>
        </div>
      ))}
    </div>
  );
}

function PanelExport() {
  const rows = [
    ['01_iphone-fold-unfolded_780x844_3x.png', '2340x2532'],
    ['02_desktop-fhd_1920x1080_2x.png', '3840x2160'],
    ['03_ipad-pro-13_1024x1366_2x.png', '2048x2732'],
  ] as const;
  return (
    <div className="w-full max-w-md border border-line-strong bg-surface">
      <div className="flex items-center justify-between border-b border-line bg-raised px-4 py-2 font-mono text-[10px] uppercase tracking-[0.14em] text-mute">
        <span>Export</span>
        <span className="text-signal">3 files + manifest.json</span>
      </div>
      <ul>
        {rows.map(([name, size]) => (
          <li key={name} className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
            <span className="min-w-0 truncate font-mono text-xs">{name}</span>
            <span className="shrink-0 font-mono text-[10px] text-mute">{size}</span>
          </li>
        ))}
      </ul>
      <div className="px-4 py-3 font-mono text-[10px] text-mute">sha256 verified for every file</div>
    </div>
  );
}

export function Workflow() {
  const root = useRef<HTMLElement>(null);
  const pin = useRef<HTMLDivElement>(null);

  useGSAP(
    () => {
      const section = root.current;
      const pinEl = pin.current;
      if (!section || !pinEl) return;
      const mm = gsap.matchMedia();

      mm.add(`(min-width: 1024px) and ${MOTION_OK}`, () => {
        section.classList.add('is-pinned');
        const panels = gsap.utils.toArray<HTMLElement>('[data-panel]', section);
        const steps = gsap.utils.toArray<HTMLElement>('[data-step]', section);

        gsap.set('[data-progress]', { scaleY: 0, transformOrigin: 'top' });
        gsap.set(panels.slice(1), { autoAlpha: 0, y: 48 });
        gsap.set(steps.slice(1), { opacity: 0.35 });

        const tl = gsap.timeline({
          defaults: { ease: 'power2.inOut' },
          scrollTrigger: { trigger: pinEl, start: 'top top+=64', end: '+=2200', pin: true, scrub: 0.6 },
        });
        tl.to('[data-progress]', { scaleY: 1, ease: 'none', duration: 3 }, 0);
        for (let i = 1; i < panels.length; i += 1) {
          tl.to(panels[i - 1]!, { autoAlpha: 0, y: -48, duration: 0.5 }, i - 0.25)
            .to(steps[i - 1]!, { opacity: 0.35, duration: 0.5 }, i - 0.25)
            .to(panels[i]!, { autoAlpha: 1, y: 0, duration: 0.5 }, i)
            .to(steps[i]!, { opacity: 1, duration: 0.5 }, i);
        }
        tl.to({}, { duration: 0.6 });

        return () => section.classList.remove('is-pinned');
      });

      return () => mm.revert();
    },
    { scope: root },
  );

  const panels = [<PanelUrl key="u" />, <PanelScreens key="s" />, <PanelExport key="e" />];

  return (
    <section id="how" ref={root} className="border-b border-line bg-ink [&.is-pinned_[data-panel]]:absolute [&.is-pinned_[data-panel]]:inset-0">
      <div ref={pin} className="mx-auto max-w-[1440px] px-5 py-20 sm:px-8 lg:flex lg:min-h-[calc(100svh-4rem)] lg:flex-col lg:justify-center lg:py-10">
        <div className="grid grid-cols-[minmax(0,1fr)] gap-12 lg:grid-cols-2 lg:items-center lg:gap-20">
          <div>
            <p className="eyebrow">How it works</p>
            <h2 className="display mt-4 text-[clamp(2.6rem,7vw,6rem)]">
              Three steps.
              <br />
              No manual.
            </h2>

            <div className="relative mt-12 pl-8">
              <div className="absolute bottom-0 left-0 top-0 w-px bg-line" aria-hidden="true" />
              <div
                data-progress
                className="absolute bottom-0 left-0 top-0 w-px origin-top bg-signal"
                aria-hidden="true"
              />
              <ol className="space-y-10">
                {STEPS.map((s) => (
                  <li key={s.n} data-step>
                    <div className="flex items-baseline gap-4">
                      <span className="font-mono text-sm text-signal">{s.n}</span>
                      <h3 className="text-2xl font-extrabold tracking-tight sm:text-3xl">{s.title}</h3>
                    </div>
                    <p className="mt-2 max-w-md text-mute">{s.text}</p>
                  </li>
                ))}
              </ol>
            </div>
          </div>

          <div className="relative flex min-h-[380px] items-center justify-center max-lg:flex-col max-lg:gap-8 lg:min-h-[420px]">
            {panels.map((panel, i) => (
              <div key={STEPS[i]!.n} data-panel className="flex w-full items-center justify-center">
                {panel}
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
