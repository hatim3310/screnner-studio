import { useRef } from 'react';
import { TICKER_ITEMS } from '../data';
import { MOTION_OK, gsap, useGSAP } from '../lib/gsap';

export function Ticker() {
  const root = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);

  useGSAP(
    () => {
      const node = track.current;
      if (!node) return;
      const mm = gsap.matchMedia();
      mm.add(MOTION_OK, () => {
        const tween = gsap.to(node, { xPercent: -50, duration: 38, ease: 'none', repeat: -1 });
        const pause = () => tween.pause();
        const play = () => tween.play();
        const host = root.current;
        host?.addEventListener('pointerenter', pause);
        host?.addEventListener('pointerleave', play);
        return () => {
          host?.removeEventListener('pointerenter', pause);
          host?.removeEventListener('pointerleave', play);
        };
      });
      return () => mm.revert();
    },
    { scope: root },
  );

  const row = (hidden: boolean) =>
    TICKER_ITEMS.map((item) => (
      <span
        key={`${hidden ? 'b' : 'a'}-${item}`}
        aria-hidden={hidden || undefined}
        className="flex shrink-0 items-center gap-8 px-4 font-mono text-sm uppercase tracking-[0.14em] text-mute"
      >
        {item}
        <span className="h-2 w-2 bg-signal" aria-hidden="true" />
      </span>
    ));

  return (
    <div ref={root} className="overflow-hidden border-b border-line bg-surface py-5" aria-label="Supported screens">
      <div ref={track} className="flex w-max">
        <div className="flex shrink-0">{row(false)}</div>
        <div className="flex shrink-0">{row(true)}</div>
      </div>
    </div>
  );
}
