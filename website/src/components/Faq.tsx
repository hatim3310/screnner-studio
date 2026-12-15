import { useRef } from 'react';
import { Plus } from 'lucide-react';
import { FAQ } from '../data';
import { useReveal } from '../lib/useReveal';

export function Faq() {
  const root = useRef<HTMLElement>(null);
  useReveal(root);

  return (
    <section id="faq" ref={root} className="border-b border-line bg-ink">
      <div className="mx-auto grid max-w-[1440px] gap-10 px-5 py-20 sm:px-8 lg:grid-cols-[0.8fr_1.2fr] lg:py-28">
        <div data-reveal>
          <p className="eyebrow">FAQ</p>
          <h2 className="display mt-4 text-[clamp(2.6rem,7vw,6rem)]">
            Quick
            <br />
            answers.
          </h2>
        </div>
        <div className="border-t border-line">
          {FAQ.map((item) => (
            <details key={item.q} data-reveal className="group border-b border-line">
              <summary className="flex cursor-pointer items-center justify-between gap-6 py-6 text-lg font-bold tracking-tight sm:text-xl">
                {item.q}
                <Plus className="faq-icon h-5 w-5 shrink-0 text-signal transition-transform" aria-hidden="true" />
              </summary>
              <p className="max-w-2xl pb-6 text-mute">{item.a}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}
