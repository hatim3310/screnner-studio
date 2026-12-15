import { useRef } from 'react';
import { FEATURES } from '../data';
import { useReveal } from '../lib/useReveal';

export function Features() {
  const root = useRef<HTMLElement>(null);
  useReveal(root);

  return (
    <section id="features" ref={root} className="border-b border-line bg-ink">
      <div className="mx-auto max-w-[1440px] px-5 py-20 sm:px-8 lg:py-28">
        <div className="grid gap-10 lg:grid-cols-[0.8fr_1.2fr]">
          <div data-reveal className="lg:sticky lg:top-28 lg:self-start">
            <p className="eyebrow">Features</p>
            <h2 className="display mt-4 text-[clamp(2.6rem,7vw,6rem)]">
              Built for
              <br />
              people who
              <br />
              <span className="text-signal">ship.</span>
            </h2>
            <p className="mt-6 max-w-sm text-lg text-mute">
              Designers, QA and developers use SCRENNER to check every breakpoint before launch, with a calm interface
              that needs no tutorial.
            </p>
          </div>

          <ul className="border-t border-line">
            {FEATURES.map((f) => (
              <li
                key={f.n}
                data-reveal
                className="grid gap-x-8 gap-y-3 border-b border-line py-8 sm:grid-cols-[4.5rem_1fr] md:grid-cols-[4.5rem_1fr_auto]"
              >
                <span className="font-mono text-sm text-signal">{f.n}</span>
                <div>
                  <h3 className="text-2xl font-extrabold tracking-tight">{f.title}</h3>
                  <p className="mt-2 max-w-xl text-mute">{f.text}</p>
                </div>
                <span className="font-mono text-xs uppercase tracking-[0.1em] text-mute sm:col-start-2 md:col-start-3 md:self-start md:text-right">
                  {f.spec}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}
