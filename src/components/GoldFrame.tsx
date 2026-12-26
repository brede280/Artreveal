import React, { useId } from 'react';

interface GoldFrameProps {
  children: React.ReactNode;
  className?: string;
  compact?: boolean;
  onClick?: () => void;
  ariaLabel?: string;
}

/**
 * Ornate corner flourish rendered as crisp inline SVG so the antique baroque
 * gold moulding stays razor-sharp at every resolution inside the 9:16 frame.
 */
function CornerOrnament({ position }: { position: 'tl' | 'tr' | 'bl' | 'br' }) {
  const gradId = useId();
  const rotate =
    position === 'tl'
      ? ''
      : position === 'tr'
        ? 'scale(-1, 1)'
        : position === 'bl'
          ? 'scale(1, -1)'
          : 'scale(-1, -1)';

  const posClass =
    position === 'tl'
      ? '-top-[3px] -left-[3px]'
      : position === 'tr'
        ? '-top-[3px] -right-[3px]'
        : position === 'bl'
          ? '-bottom-[3px] -left-[3px]'
          : '-bottom-[3px] -right-[3px]';

  return (
    <svg
      viewBox="0 0 40 40"
      aria-hidden="true"
      className={`pointer-events-none absolute z-20 h-7 w-7 ${posClass}`}
      style={rotate ? { transform: rotate } : undefined}
    >
      <path
        d="M2 38V14C2 7.4 7.4 2 14 2H38L32 7.5H15C10.8 7.5 7.5 10.8 7.5 15V32L2 38Z"
        fill={`url(#${gradId})`}
        stroke="#4f350a"
        strokeWidth="1"
      />
      <path
        d="M6.5 28V16C6.5 10.7 10.7 6.5 16 6.5H28"
        fill="none"
        stroke="#fff3c6"
        strokeWidth="1"
        strokeOpacity="0.65"
      />
      <circle cx="9.5" cy="9.5" r="2.2" fill="#f7e7ae" stroke="#5b3e0c" strokeWidth="0.8" />
      <defs>
        <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#fff0b8" />
          <stop offset="45%" stopColor="#cfa44a" />
          <stop offset="100%" stopColor="#6f4d11" />
        </linearGradient>
      </defs>
    </svg>
  );
}

export const GoldFrame: React.FC<GoldFrameProps> = ({
  children,
  className = '',
  compact = false,
  onClick,
  ariaLabel,
}) => {
  const outerPad = compact ? 'p-[9px]' : 'p-[12px]';
  const innerPad = compact ? 'p-[3px]' : 'p-[4px]';

  const frameContent = (
    <div className={`gold-frame-outer ${outerPad} ${className}`}>
      <CornerOrnament position="tl" />
      <CornerOrnament position="tr" />
      <CornerOrnament position="bl" />
      <CornerOrnament position="br" />
      <div className={`gold-frame-inner h-full w-full ${innerPad}`}>
        <div className="gold-frame-rabbet h-full w-full">{children}</div>
      </div>
    </div>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        aria-label={ariaLabel}
        className="block h-full w-full cursor-zoom-in text-left focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#f0d78c]"
      >
        {frameContent}
      </button>
    );
  }

  return frameContent;
};
