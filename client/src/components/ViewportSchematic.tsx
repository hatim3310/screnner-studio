import { useRef } from 'react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import type { DevicePreset } from '@shared/devices';
import type { Orientation } from '@shared/schemas';
import { resolveEffectiveDimensions } from './DeviceSilhouette';

gsap.registerPlugin(useGSAP);

interface ViewportSchematicProps {
  device: DevicePreset;
  orientation: Orientation;
  dpr: number;
  showFoldCrease: boolean;
  selectedCount: number;
}

export function ViewportSchematic({
  device,
  orientation,
  dpr,
  showFoldCrease,
  selectedCount,
}: ViewportSchematicProps) {
  const stageRef = useRef<HTMLDivElement>(null);

  const effective = resolveEffectiveDimensions(device, orientation);
  const w = effective.width;
  const h = effective.height;

  // Scale proportionally into a responsive preview box that fits 375px mobile cleanly
  const maxBoxW = 360;
  const maxBoxH = 260;
  const scale = Math.min(maxBoxW / w, maxBoxH / h);
  const drawW = Math.max(96, Math.round(w * scale));
  const drawH = Math.max(96, Math.round(h * scale));

  const isUnfolded = device.isFoldable && effective.foldConfig?.state === 'unfolded';
  const foldAxis = effective.foldConfig?.axis ?? 'vertical';
  const foldPositionPercent = effective.foldConfig?.foldPositionPercent ?? 50;

  useGSAP(
    () => {
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      const frame = stageRef.current?.querySelector('.schematic-frame');
      if (!frame) return;
      gsap.fromTo(
        frame,
        { scale: 0.96, opacity: 0.5 },
        { scale: 1, opacity: 1, duration: 0.32, ease: 'power3.out', clearProps: 'transform,opacity' },
      );
    },
    { scope: stageRef, dependencies: [device.id, orientation, foldAxis], revertOnUpdate: true },
  );

  return (
    <div
      ref={stageRef}
      className="flex flex-col items-center justify-center p-4 sm:p-6 text-center w-full max-w-2xl mx-auto min-w-0"
    >
      <div className="mb-4 font-mono-tech text-[11px] uppercase tracking-[0.16em] text-[var(--text-muted)]">
        Active Viewport Blueprint · {selectedCount} Screen{selectedCount === 1 ? '' : 's'} Queued
      </div>

      <div
        className="schematic-frame relative bg-[var(--bg-surface)] border-2 border-[var(--border-strong)] flex items-center justify-center max-w-full"
        style={{
          width: `min(100%, ${drawW}px)`,
          aspectRatio: `${w} / ${h}`,
          maxHeight: drawH,
        }}
      >
        {/* Corner registration marks */}
        <span
          aria-hidden="true"
          className="absolute -top-1 -left-1 w-2.5 h-2.5 border-t-2 border-l-2 border-[var(--accent)]"
        />
        <span
          aria-hidden="true"
          className="absolute -top-1 -right-1 w-2.5 h-2.5 border-t-2 border-r-2 border-[var(--accent)]"
        />
        <span
          aria-hidden="true"
          className="absolute -bottom-1 -left-1 w-2.5 h-2.5 border-b-2 border-l-2 border-[var(--accent)]"
        />
        <span
          aria-hidden="true"
          className="absolute -bottom-1 -right-1 w-2.5 h-2.5 border-b-2 border-r-2 border-[var(--accent)]"
        />

        {/* Foldable hinge guide */}
        {isUnfolded && showFoldCrease && (
          <div
            data-fold-axis={foldAxis}
            style={
              foldAxis === 'vertical'
                ? { left: `${foldPositionPercent}%` }
                : { top: `${foldPositionPercent}%` }
            }
            className={
              foldAxis === 'vertical'
                ? 'absolute inset-y-0 -translate-x-1/2 w-0 border-l-2 border-dashed border-[var(--accent)] pointer-events-none'
                : 'absolute inset-x-0 -translate-y-1/2 h-0 border-t-2 border-dashed border-[var(--accent)] pointer-events-none'
            }
          />
        )}

        <div className="px-3 sm:px-4 py-2 bg-[var(--bg-base)] border border-[var(--border-subtle)] z-10 max-w-[calc(100%-16px)]">
          <div className="text-xs font-semibold text-[var(--text-primary)]">{device.name}</div>
          <div className="font-mono-tech text-[11px] text-[var(--accent)] mt-0.5">
            {w} × {h} CSS px
          </div>
          <div className="font-mono-tech text-[10px] text-[var(--text-muted)] mt-0.5">
            Output: {Math.round(w * dpr)} × {Math.round(h * dpr)} px (@{dpr}x)
          </div>
        </div>
      </div>

      <div className="mt-5 grid grid-cols-1 sm:grid-cols-3 gap-2.5 sm:gap-3 w-full max-w-md min-w-0 font-mono-tech text-[11px]">
        <div className="p-2.5 bg-[var(--bg-surface)] border border-[var(--border-subtle)] min-w-0">
          <div className="text-[10px] text-[var(--text-muted)] uppercase">Aspect Ratio</div>
          <div className="text-[var(--text-primary)] font-semibold mt-0.5">{effective.aspectRatio}</div>
        </div>
        <div className="p-2.5 bg-[var(--bg-surface)] border border-[var(--border-subtle)] min-w-0">
          <div className="text-[10px] text-[var(--text-muted)] uppercase">Device Input</div>
          <div className="text-[var(--text-primary)] font-semibold mt-0.5">
            {device.hasTouch ? 'Touchscreen' : 'Mouse & Keyboard'}
          </div>
        </div>
        <div className="p-2.5 bg-[var(--bg-surface)] border border-[var(--border-subtle)] min-w-0">
          <div className="text-[10px] text-[var(--text-muted)] uppercase">Screen Type</div>
          <div className="text-[var(--text-primary)] font-semibold mt-0.5">
            {device.isFoldable
              ? isUnfolded
                ? `Foldable (${foldAxis === 'vertical' ? 'Side-by-Side' : 'Top-to-Bottom'} Hinge)`
                : 'Outer Cover Screen'
              : 'Flat Screen'}
          </div>
        </div>
      </div>
    </div>
  );
}
