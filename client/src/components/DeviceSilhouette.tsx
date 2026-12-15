import type { DevicePreset, FoldConfig } from '@shared/devices';
import type { Orientation } from '@shared/schemas';

export interface EffectiveDimensions {
  width: number;
  height: number;
  aspectRatio: string;
  isRotated90: boolean;
  foldConfig?: FoldConfig;
}

export function resolveEffectiveFoldConfig(
  foldConfig: FoldConfig | undefined,
  baseWidth: number,
  baseHeight: number,
  effectiveOrientation: Orientation,
): FoldConfig | undefined {
  if (!foldConfig) return undefined;
  const isRotated90 = effectiveOrientation === 'landscape' && baseWidth <= baseHeight;
  if (!isRotated90) {
    return { ...foldConfig };
  }
  const clampPercent = (p: number) => Math.min(100, Math.max(0, p));
  if (foldConfig.axis === 'vertical') {
    return {
      ...foldConfig,
      axis: 'horizontal',
      foldPositionPercent: clampPercent(foldConfig.foldPositionPercent),
    };
  }
  return {
    ...foldConfig,
    axis: 'vertical',
    foldPositionPercent: clampPercent(100 - foldConfig.foldPositionPercent),
  };
}

function flipAspectRatio(aspectRatio: string): string {
  const parts = aspectRatio.split(':');
  if (parts.length !== 2) return aspectRatio;
  const first = parts[0]?.trim();
  const second = parts[1]?.trim();
  if (!first || !second) return aspectRatio;
  return `${second}:${first}`;
}

export function resolveEffectiveDimensions(
  preset: Pick<DevicePreset, 'width' | 'height' | 'aspectRatio' | 'foldConfig'>,
  effectiveOrientation: Orientation,
): EffectiveDimensions {
  const isRotated90 = effectiveOrientation === 'landscape' && preset.width <= preset.height;
  const width =
    effectiveOrientation === 'landscape' ? Math.max(preset.width, preset.height) : preset.width;
  const height =
    effectiveOrientation === 'landscape' ? Math.min(preset.width, preset.height) : preset.height;
  const aspectRatio = isRotated90 ? flipAspectRatio(preset.aspectRatio) : preset.aspectRatio;
  const foldConfig = resolveEffectiveFoldConfig(
    preset.foldConfig,
    preset.width,
    preset.height,
    effectiveOrientation,
  );
  return { width, height, aspectRatio, isRotated90, foldConfig };
}

interface DeviceSilhouetteProps {
  preset: DevicePreset;
  active?: boolean;
  orientation?: Orientation;
  className?: string;
}

export function DeviceSilhouette({
  preset,
  active = false,
  orientation = 'portrait',
  className = 'w-7 h-7',
}: DeviceSilhouetteProps) {
  const stroke = active ? 'var(--accent)' : 'currentColor';
  const effective = resolveEffectiveDimensions(preset, orientation);

  if (preset.isFoldable && effective.foldConfig?.state === 'unfolded') {
    const isHorizontal = effective.foldConfig.axis === 'horizontal';
    const isWide = effective.width >= effective.height;
    return (
      <svg
        viewBox="0 0 32 32"
        fill="none"
        className={className}
        aria-hidden="true"
        data-fold-axis={effective.foldConfig.axis}
      >
        {isHorizontal ? (
          isWide ? (
            <>
              <rect x="4" y="6" width="24" height="20" rx="2" stroke={stroke} strokeWidth="1.75" />
              <line
                x1="4"
                y1="16"
                x2="28"
                y2="16"
                stroke="var(--accent)"
                strokeWidth="1.6"
                strokeDasharray="2.5 2"
              />
              <line x1="4" y1="14" x2="4" y2="18" stroke="var(--accent)" strokeWidth="2.2" />
              <line x1="28" y1="14" x2="28" y2="18" stroke="var(--accent)" strokeWidth="2.2" />
            </>
          ) : (
            <>
              <rect x="9" y="3" width="14" height="26" rx="2" stroke={stroke} strokeWidth="1.75" />
              <line
                x1="9"
                y1="16"
                x2="23"
                y2="16"
                stroke="var(--accent)"
                strokeWidth="1.5"
                strokeDasharray="2 2"
              />
              <circle cx="16" cy="6" r="0.9" fill={stroke} />
            </>
          )
        ) : (
          <>
            <rect x="4" y="5" width="24" height="22" rx="2" stroke={stroke} strokeWidth="1.75" />
            <line
              x1="16"
              y1="5"
              x2="16"
              y2="27"
              stroke="var(--accent)"
              strokeWidth="1.6"
              strokeDasharray="2.5 2"
            />
            <line x1="14" y1="5" x2="18" y2="5" stroke="var(--accent)" strokeWidth="2.2" />
            <line x1="14" y1="27" x2="18" y2="27" stroke="var(--accent)" strokeWidth="2.2" />
          </>
        )}
      </svg>
    );
  }

  if (preset.category === 'foldable' || preset.category === 'mobile') {
    if (effective.isRotated90) {
      return (
        <svg viewBox="0 0 32 32" fill="none" className={className} aria-hidden="true">
          <rect x="3" y="9" width="26" height="14" rx="2.5" stroke={stroke} strokeWidth="1.75" />
          <line x1="6.5" y1="13" x2="6.5" y2="19" stroke={stroke} strokeWidth="1.5" />
          <line x1="26" y1="14" x2="26" y2="18" stroke={stroke} strokeWidth="1.5" />
        </svg>
      );
    }
    return (
      <svg viewBox="0 0 32 32" fill="none" className={className} aria-hidden="true">
        <rect x="9" y="3" width="14" height="26" rx="2.5" stroke={stroke} strokeWidth="1.75" />
        <line x1="13" y1="6.5" x2="19" y2="6.5" stroke={stroke} strokeWidth="1.5" />
        <line x1="14" y1="26" x2="18" y2="26" stroke={stroke} strokeWidth="1.5" />
      </svg>
    );
  }

  if (preset.category === 'tablet') {
    if (effective.isRotated90) {
      return (
        <svg viewBox="0 0 32 32" fill="none" className={className} aria-hidden="true">
          <rect x="4" y="6" width="24" height="20" rx="2" stroke={stroke} strokeWidth="1.75" />
          <circle cx="25.5" cy="16" r="0.9" fill={stroke} />
        </svg>
      );
    }
    return (
      <svg viewBox="0 0 32 32" fill="none" className={className} aria-hidden="true">
        <rect x="6" y="4" width="20" height="24" rx="2" stroke={stroke} strokeWidth="1.75" />
        <circle cx="16" cy="25.5" r="0.9" fill={stroke} />
      </svg>
    );
  }

  if (preset.category === 'laptop') {
    return (
      <svg viewBox="0 0 32 32" fill="none" className={className} aria-hidden="true">
        <rect x="5" y="6" width="22" height="15" rx="1.5" stroke={stroke} strokeWidth="1.75" />
        <path d="M2.5 23.5H29.5" stroke={stroke} strokeWidth="2" strokeLinecap="square" />
      </svg>
    );
  }

  if (preset.category === 'desktop') {
    return (
      <svg viewBox="0 0 32 32" fill="none" className={className} aria-hidden="true">
        <rect x="3" y="5" width="26" height="17" rx="1" stroke={stroke} strokeWidth="1.75" />
        <line x1="16" y1="22" x2="16" y2="26.5" stroke={stroke} strokeWidth="1.75" />
        <line x1="10" y1="26.5" x2="22" y2="26.5" stroke={stroke} strokeWidth="1.75" />
      </svg>
    );
  }

  // TV & Social
  return (
    <svg viewBox="0 0 32 32" fill="none" className={className} aria-hidden="true">
      <rect x="4" y="6" width="24" height="20" stroke={stroke} strokeWidth="1.75" />
      <path d="M9 12H13M9 12V16M23 20H19M23 20V16" stroke="var(--accent)" strokeWidth="1.6" />
    </svg>
  );
}
