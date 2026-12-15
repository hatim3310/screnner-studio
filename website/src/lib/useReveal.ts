import { type RefObject } from 'react';
import { MOTION_OK, gsap, useGSAP } from './gsap';

/**
 * Fades and lifts every [data-reveal] element inside the scope as the section scrolls in.
 * Elements stay fully visible when the visitor prefers reduced motion.
 */
export function useReveal(scope: RefObject<HTMLElement | null>): void {
  useGSAP(
    () => {
      const root = scope.current;
      if (!root) return;
      const mm = gsap.matchMedia();
      mm.add(MOTION_OK, () => {
        const targets = root.querySelectorAll('[data-reveal]');
        if (targets.length === 0) return;
        gsap.from(targets, {
          y: 36,
          opacity: 0,
          duration: 0.85,
          ease: 'power3.out',
          stagger: 0.09,
          scrollTrigger: { trigger: root, start: 'top 78%', once: true },
        });
      });
      return () => mm.revert();
    },
    { scope },
  );
}
