interface MarkProps {
  className?: string;
}

/** SCRENNER viewfinder mark: four orange corners around a framed, creased screen. */
export function Mark({ className = 'h-8 w-8' }: MarkProps) {
  return (
    <svg viewBox="0 0 128 128" fill="none" className={className} aria-hidden="true">
      <rect width="128" height="128" fill="#0D0E10" />
      <rect x="6" y="6" width="116" height="116" stroke="#272B33" strokeWidth="4" />
      <path d="M28 48V28H48" stroke="#FF4D00" strokeWidth="8" strokeLinecap="square" />
      <path d="M80 28H100V48" stroke="#FF4D00" strokeWidth="8" strokeLinecap="square" />
      <path d="M100 80V100H80" stroke="#FF4D00" strokeWidth="8" strokeLinecap="square" />
      <path d="M48 100H28V80" stroke="#FF4D00" strokeWidth="8" strokeLinecap="square" />
      <rect x="42.5" y="42.5" width="43" height="43" stroke="#F4F5F7" strokeWidth="5" />
      <line x1="64" y1="47" x2="64" y2="81" stroke="#FF4D00" strokeWidth="4" strokeDasharray="6 4" />
    </svg>
  );
}
