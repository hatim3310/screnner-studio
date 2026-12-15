import { useRef, useState } from 'react';
import { DEVICES } from '../data';
import { MOTION_OK, gsap, useGSAP } from '../lib/gsap';
import { useReveal } from '../lib/useReveal';

const DPR_OPTIONS = [1, 2, 3, 4] as const;

export function ViewportLab() {
  const root = useRef<HTMLElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const [deviceId, setDeviceId] = useState<string>('iphone-fold-unfolded');
  const [dprOverride, setDprOverride] = useState<number | null>(null);

  const device = DEVICES.find((d) => d.id === deviceId) ?? DEVICES[0]!;
  const dpr = dprOverride ?? device.dpr;

  useReveal(root);

  // Morph the preview frame to the selected screen's real aspect ratio.
  useGSAP(
    () => {
      const stageEl = stage.current;
      const frameEl = frame.current;
      if (!stageEl || !frameEl) return;
      const reduce = !window.matchMedia(MOTION_OK).matches;

      const layout = (animate: boolean) => {
        const box = stageEl.getBoundingClientRect();
        const maxW = Math.max(120, box.width - 72);
        const maxH = Math.max(120, box.height - 72);
        const scale = Math.min(maxW / device.w, maxH / device.h);
        gsap.to(frameEl, {
          width: Math.max(56, Math.round(device.w * scale)),
          height: Math.max(56, Math.round(device.h * scale)),
          duration: animate && !reduce ? 0.6 : 0,
          ease: 'power3.inOut',
          overwrite: true,
        });
      };

      layout(true);
      const onResize = () => layout(false);
      window.addEventListener('resize', onResize);
      return () => window.removeEventListener('resize', onResize);
    },
    { scope: root, dependencies: [device.id] },
  );

  const groups = Array.from(new Set(DEVICES.map((d) => d.group)));

  return (
    <section id="devices" ref={root} className="border-b border-line bg-ink">
      <div className="mx-auto max-w-[1440px] px-5 py-20 sm:px-8 lg:py-28">
        <div className="grid gap-6 lg:grid-cols-[1fr_1.2fr] lg:items-end">
          <div data-reveal>
            <p className="eyebrow">Screen lab</p>
            <h2 className="display mt-4 text-[clamp(2.6rem,7vw,6rem)]">
              Every screen.
              <br />
              <span className="text-signal">Real</span> sizes.
            </h2>
          </div>
          <p data-reveal className="max-w-xl text-lg text-mute">
            Select a screen to see its true proportions and the exact pixel size SCRENNER will export. Foldables show
            their crease axis.
          </p>
        </div>

        <div className="mt-14 grid gap-px border border-line bg-line lg:grid-cols-[360px_1fr]">
          {/* Device list */}
          <div data-reveal className="max-h-[560px] overflow-y-auto bg-surface" role="radiogroup" aria-label="Choose a screen">
            {groups.map((group) => (
              <div key={group}>
                <p className="eyebrow sticky top-0 border-b border-line bg-surface px-5 py-3">{group}</p>
                {DEVICES.filter((d) => d.group === group).map((d) => {
                  const active = d.id === deviceId;
                  return (
                    <button
                      key={d.id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => {
                        setDeviceId(d.id);
                        setDprOverride(null);
                      }}
                      className={`flex w-full cursor-pointer items-center justify-between gap-4 border-b border-line px-5 py-3.5 text-left transition-colors ${
                        active ? 'bg-raised text-paper' : 'text-mute hover:bg-raised hover:text-paper'
                      }`}
                    >
                      <span className="flex items-center gap-3">
                        <span className={`h-3 w-1 ${active ? 'bg-signal' : 'bg-line-strong'}`} aria-hidden="true" />
                        <span className="text-[0.95rem] font-semibold">{d.name}</span>
                      </span>
                      <span className="font-mono text-xs">
                        {d.w}x{d.h}
                      </span>
                    </button>
                  );
                })}
              </div>
            ))}
          </div>

          {/* Stage */}
          <div data-reveal className="flex min-h-[460px] flex-col bg-ink">
            <div ref={stage} className="draft-grid relative flex flex-1 items-center justify-center overflow-hidden">
              <div
                ref={frame}
                className={`relative border-2 ${device.fold ? 'border-signal' : 'border-paper'} bg-surface`}
                style={{ width: 160, height: 160 }}
              >
                <div className="absolute inset-0 space-y-2 p-3">
                  <div className="h-2 w-2/3 bg-raised" />
                  <div className="h-2 w-1/2 bg-raised" />
                  <div className="mt-3 h-1/3 border border-line bg-raised" />
                  <div className="h-5 w-1/3 bg-signal" />
                </div>
                {device.fold === 'vertical' && (
                  <div className="absolute inset-y-0 left-1/2 border-l-2 border-dashed border-signal" aria-hidden="true" />
                )}
                {device.fold === 'horizontal' && (
                  <div className="absolute inset-x-0 top-1/2 border-t-2 border-dashed border-signal" aria-hidden="true" />
                )}
                <span className="absolute -left-2 -top-2 h-3 w-3 border-l-2 border-t-2 border-signal" aria-hidden="true" />
                <span className="absolute -right-2 -top-2 h-3 w-3 border-r-2 border-t-2 border-signal" aria-hidden="true" />
                <span className="absolute -bottom-2 -left-2 h-3 w-3 border-b-2 border-l-2 border-signal" aria-hidden="true" />
                <span className="absolute -bottom-2 -right-2 h-3 w-3 border-b-2 border-r-2 border-signal" aria-hidden="true" />
              </div>
            </div>

            <div className="grid gap-px border-t border-line bg-line sm:grid-cols-[1.2fr_1fr_1fr]">
              <div className="bg-surface p-5">
                <p className="eyebrow">Screen</p>
                <p className="mt-2 text-lg font-bold" aria-live="polite">
                  {device.name}
                </p>
                <p className="mt-1 font-mono text-xs text-mute">
                  {device.w} x {device.h} CSS px{device.fold ? ` / ${device.fold} crease` : ''}
                </p>
              </div>
              <div className="bg-surface p-5">
                <p className="eyebrow">Export size</p>
                <p className="mt-2 font-mono text-lg font-bold text-signal" aria-live="polite">
                  {Math.round(device.w * dpr)} x {Math.round(device.h * dpr)}
                </p>
                <p className="mt-1 font-mono text-xs text-mute">pixels @{dpr}x</p>
              </div>
              <div className="bg-surface p-5">
                <p className="eyebrow" id="dpr-label">
                  Density
                </p>
                <div className="mt-2 flex" role="radiogroup" aria-labelledby="dpr-label">
                  {DPR_OPTIONS.map((opt) => (
                    <button
                      key={opt}
                      type="button"
                      role="radio"
                      aria-checked={dpr === opt}
                      onClick={() => setDprOverride(opt)}
                      className={`flex-1 cursor-pointer border border-line-strong py-2 font-mono text-sm transition-colors ${
                        dpr === opt ? 'border-signal bg-signal text-ink' : 'text-mute hover:text-paper'
                      }`}
                    >
                      {opt}x
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
