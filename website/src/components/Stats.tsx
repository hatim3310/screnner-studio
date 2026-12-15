import { useRef } from 'react';
import { MOTION_OK, gsap, useGSAP } from '../lib/gsap';

const STATS = [
  { value: 27, suffix: '', label: 'Built-in screens' },
  { value: 4, suffix: 'x', label: 'Master DPI' },
  { value: 4, suffix: '', label: 'Export formats' },
  { value: 0, suffix: '', label: 'Cloud uploads' },
] as const;

export function Stats() {
  const root = useRef<HTMLElement>(null);

  useGSAP(
    () => {
      const el = root.current;
      if (!el) return;
      const mm = gsap.matchMedia();
      mm.add(MOTION_OK, () => {
        el.querySelectorAll<HTMLElement>('[data-value]').forEach((node) => {
          const target = Number(node.dataset.value ?? 0);
          if (target === 0) return;
          const counter = { v: 0 };
          gsap.to(counter, {
            v: target,
            duration: 1.4,
            ease: 'power2.out',
            onUpdate: () => {
              node.textContent = String(Math.round(counter.v));
            },
            scrollTrigger: { trigger: el, start: 'top 85%', once: true },
          });
          node.textContent = '0';
        });
      });
      return () => mm.revert();
    },
    { scope: root },
  );

  return (
    <section ref={root} aria-label="SCRENNER in numbers" className="border-y border-line bg-ink">
      <dl className="mx-auto grid max-w-[1440px] grid-cols-2 lg:grid-cols-4">
        {STATS.map((s, i) => (
          <div
            key={s.label}
            className={`border-line px-5 py-8 sm:px-8 ${i % 2 === 1 ? 'border-l' : ''} ${i >= 2 ? 'border-t lg:border-t-0' : ''} ${i > 0 ? 'lg:border-l' : ''}`}
          >
            <dt className="eyebrow order-2">{s.label}</dt>
            <dd className="display mt-3 text-[clamp(3rem,7vw,5.5rem)]">
              <span data-value={s.value}>{s.value}</span>
              <span className="text-signal">{s.suffix}</span>
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
