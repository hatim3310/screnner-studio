interface MarkProps {
  className?: string;
}

/** SCRENNER 6-ray architectural emblem matching the 3D Hero sculpture: three chamfered crossing bars with a signal-orange core ring. */
export function Mark({ className = 'h-8 w-8' }: MarkProps) {
  return (
    <svg viewBox="0 0 128 128" fill="none" className={className} aria-hidden="true">
      <rect width="128" height="128" fill="#0D0E10" />
      <rect x="4" y="4" width="120" height="120" stroke="#272B33" strokeWidth="4" />

      {/* 6-ray beveled obsidian-and-orange emblem (0, 60, 120 deg) */}
      <g transform="translate(64 64)">
        <rect
          x="-13"
          y="-46"
          width="26"
          height="92"
          rx="6"
          fill="#1B1E23"
          stroke="#FF4D00"
          strokeWidth="3.5"
        />
        <rect
          x="-13"
          y="-46"
          width="26"
          height="92"
          rx="6"
          transform="rotate(60)"
          fill="#1B1E23"
          stroke="#FF4D00"
          strokeWidth="3.5"
        />
        <rect
          x="-13"
          y="-46"
          width="26"
          height="92"
          rx="6"
          transform="rotate(120)"
          fill="#1B1E23"
          stroke="#F4F5F7"
          strokeWidth="3.5"
        />
        {/* Clean inner silhouette fill so overlapping strokes never clutter the core */}
        <rect x="-10.5" y="-43" width="21" height="86" rx="4.5" fill="#141619" />
        <rect x="-10.5" y="-43" width="21" height="86" rx="4.5" transform="rotate(60)" fill="#141619" />
        <rect x="-10.5" y="-43" width="21" height="86" rx="4.5" transform="rotate(120)" fill="#141619" />

        {/* Central signal-orange torus ring matching the 3D Hero core */}
        <circle cx="0" cy="0" r="18" fill="#0D0E10" stroke="#FF4D00" strokeWidth="7.5" />
      </g>
    </svg>
  );
}
