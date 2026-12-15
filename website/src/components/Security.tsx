import { useRef } from 'react';
import { SECURITY_LAYERS } from '../data';
import { MOTION_OK, gsap, useGSAP } from '../lib/gsap';
import { useReveal } from '../lib/useReveal';

const FLOW = ['Desktop shell', '127.0.0.1', 'SSRF firewall', 'Ephemeral Chromium', 'Local SQLite'] as const;

export function Security() {
  const root = useRef<HTMLElement>(null);
  useReveal(root);

  useGSAP(
    () => {
      const el = root.current;
      if (!el) return;
      const mm = gsap.matchMedia();
      mm.add(MOTION_OK, () => {
        const tl = gsap.timeline({ scrollTrigger: { trigger: '[data-flow]', start: 'top 80%', once: true } });
        tl.from('[data-flow-line]', { scaleX: 0, transformOrigin: 'left center', duration: 1.1, ease: 'power2.inOut' }).from(
          '[data-flow-node]',
          { y: 16, opacity: 0, duration: 0.5, stagger: 0.14, ease: 'power3.out' },
          0.1,
        );
      });
      return () => mm.revert();
    },
    { scope: root },
  );

  return (
    <section id="security" ref={root} className="border-b border-line bg-surface">
      <div className="mx-auto max-w-[1440px] px-5 py-20 sm:px-8 lg:py-28">
        <div className="grid gap-6 lg:grid-cols-[1fr_1fr] lg:items-end">
          <div data-reveal>
            <p className="eyebrow">Security</p>
            <h2 className="display mt-4 text-[clamp(2.6rem,7vw,6rem)]">
              Nothing leaves
              <br />
              your <span className="text-signal">machine.</span>
            </h2>
          </div>
          <p data-reveal className="max-w-xl text-lg text-mute">
            Opening untrusted pages is risky, so every capture runs through strict local boundaries. Web pages cannot
            reach your network, your files, or the cloud metadata endpoints.
          </p>
        </div>

        <div data-flow className="mt-14">
          <div className="relative">
            <div data-flow-line className="absolute left-0 right-0 top-[7px] h-px bg-line-strong max-md:hidden" aria-hidden="true" />
            <ol className="relative grid gap-4 md:grid-cols-5">
              {FLOW.map((node, i) => (
                <li key={node} data-flow-node className="flex items-center gap-3 md:flex-col md:items-start md:gap-4">
                  <span className="h-[15px] w-[15px] shrink-0 bg-signal" aria-hidden="true" />
                  <span className="font-mono text-xs uppercase tracking-[0.12em] text-paper">
                    <span className="mr-2 text-mute">0{i + 1}</span>
                    {node}
                  </span>
                </li>
              ))}
            </ol>
          </div>
        </div>

        <dl className="mt-16 grid gap-px border border-line bg-line md:grid-cols-2 lg:grid-cols-3">
          {SECURITY_LAYERS.map((layer) => (
            <div key={layer.title} data-reveal className="bg-ink p-7">
              <dt className="text-xl font-extrabold tracking-tight">{layer.title}</dt>
              <dd className="mt-3 text-mute">{layer.text}</dd>
            </div>
          ))}
          <div data-reveal className="flex flex-col justify-between bg-signal p-7 text-ink">
            <p className="text-xl font-extrabold tracking-tight">Audited and tested</p>
            <p className="mt-3 font-medium">
              118 automated tests, zero known high or critical dependency vulnerabilities, and an open threat model in
              SECURITY.md.
            </p>
          </div>
        </dl>
      </div>
    </section>
  );
}
