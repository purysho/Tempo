import { useId } from 'react';

interface DialProps {
  /** 0..1 progress. */
  progress: number;
  size?: number;
  /** Hide the inner tick ring in compact contexts. */
  compact?: boolean;
  className?: string;
  title?: string;
}

/**
 * Tempo's segmented circular dial mark: an off-white 60-second ring with a
 * teal progress arc and an amber hand/tick at the leading edge.
 */
export function Dial({ progress, size = 280, compact = false, className, title }: DialProps) {
  const id = useId();
  const clamped = Math.min(1, Math.max(0, Number.isFinite(progress) ? progress : 0));
  const cx = 120;
  const cy = 120;
  const radius = 96;
  const circumference = 2 * Math.PI * radius;
  const arc = circumference * clamped;
  const angle = clamped * 2 * Math.PI - Math.PI / 2;
  const handX = cx + Math.cos(angle) * (radius - 16);
  const handY = cy + Math.sin(angle) * (radius - 16);
  const outerX = cx + Math.cos(angle) * (radius + 15);
  const outerY = cy + Math.sin(angle) * (radius + 15);
  const segmentCount = compact ? 0 : 12;

  return (
    <svg
      className={`dial ${className ?? ''}`}
      viewBox="0 0 240 240"
      width={size}
      height={size}
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      focusable="false"
    >
      {title ? <title>{title}</title> : null}
      <circle cx={cx} cy={cy} r={radius} fill="none" stroke="var(--dial-track)" strokeWidth={14} />
      {Array.from({ length: segmentCount }, (_, index) => {
        const tickAngle = (index / segmentCount) * 2 * Math.PI - Math.PI / 2;
        const inner = radius - 26;
        const outer = radius - 19;
        return (
          <line
            key={index}
            x1={cx + Math.cos(tickAngle) * inner}
            y1={cy + Math.sin(tickAngle) * inner}
            x2={cx + Math.cos(tickAngle) * outer}
            y2={cy + Math.sin(tickAngle) * outer}
            stroke="var(--dial-segment)"
            strokeWidth={index % 3 === 0 ? 3.2 : 2}
            strokeLinecap="round"
          />
        );
      })}
      <circle
        cx={cx}
        cy={cy}
        r={radius}
        fill="none"
        stroke={`url(#${id}-arc)`}
        strokeWidth={14}
        strokeLinecap="round"
        strokeDasharray={`${arc} ${circumference}`}
        transform={`rotate(-90 ${cx} ${cy})`}
        className="dial-arc"
      />
      <line x1={cx} y1={cy} x2={handX} y2={handY} stroke="var(--dial-hand)" strokeWidth={3} strokeLinecap="round" />
      <circle cx={cx} cy={cy} r={6} fill="var(--dial-hand)" />
      <rect
        x={outerX - 4.5}
        y={outerY - 4.5}
        width={9}
        height={9}
        rx={2.5}
        fill="var(--dial-tick)"
        transform={`rotate(${(clamped * 360).toFixed(1)} ${outerX} ${outerY})`}
      />
      <defs>
        <linearGradient id={`${id}-arc`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="var(--dial-arc-start)" />
          <stop offset="100%" stopColor="var(--dial-arc-end)" />
        </linearGradient>
      </defs>
    </svg>
  );
}

/** Small brand mark used in the header and projector corner. */
export function BrandMark({ size = 36 }: { size?: number }) {
  return (
    <svg viewBox="0 0 64 64" width={size} height={size} aria-hidden="true" focusable="false" className="brand-mark">
      <circle cx="32" cy="32" r="25" fill="none" stroke="var(--brand-track, #F7F5EF)" strokeOpacity="0.28" strokeWidth="6" />
      <circle
        cx="32"
        cy="32"
        r="25"
        fill="none"
        stroke="#187D78"
        strokeWidth="6"
        strokeLinecap="round"
        strokeDasharray={`${2 * Math.PI * 25 * 0.62} ${2 * Math.PI * 25}`}
        transform="rotate(-90 32 32)"
      />
      <line x1="32" y1="32" x2="32" y2="19" stroke="#E9B44C" strokeWidth="4.5" strokeLinecap="round" />
      <rect x="28.5" y="3" width="7" height="7" rx="2" fill="#E9B44C" transform="rotate(38 32 6.5)" />
      <circle cx="32" cy="32" r="4" fill="#E9B44C" />
    </svg>
  );
}
