import React, { useEffect, useRef, useState } from 'react';
import { Hand } from 'lucide-react';
import { GoldFrame } from './GoldFrame';
import { Painting } from '../data/paintings';

interface TileZoomOverlayProps {
  painting: Painting;
  gridSize: number;
  tileIndex: number;
  aspectRatio: number;
  durationMs?: number;
  playerNames: [string, string];
  isTvMode: boolean;
  onFinish: () => void;
  onBuzz: (playerIdx: 0 | 1) => void;
}

/**
 * Smoothly zooms a single newly revealed tile up to fullscreen size for detailed
 * viewing, shows a subtle 1.5-second countdown bar, and zooms gracefully back out
 * to the complete painting overview.
 */
export const TileZoomOverlay: React.FC<TileZoomOverlayProps> = ({
  painting,
  gridSize,
  tileIndex,
  aspectRatio,
  durationMs = 1500,
  playerNames,
  isTvMode,
  onFinish,
  onBuzz,
}) => {
  const [exiting, setExiting] = useState(false);
  const closeTimerRef = useRef<number | null>(null);

  const col = tileIndex % gridSize;
  const row = Math.floor(tileIndex / gridSize);

  useEffect(() => {
    const exitTimer = window.setTimeout(() => {
      setExiting(true);
    }, durationMs);

    const doneTimer = window.setTimeout(() => {
      onFinish();
    }, durationMs + 340);

    return () => {
      window.clearTimeout(exitTimer);
      window.clearTimeout(doneTimer);
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
      }
    };
  }, [durationMs, onFinish, tileIndex]);

  const handleCloseEarly = () => {
    if (exiting) return;
    setExiting(true);
    closeTimerRef.current = window.setTimeout(() => onFinish(), 260);
  };

  return (
    <div
      className={`fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#0f0a08]/95 p-4 sm:p-6 backdrop-blur-[3px] ${
        exiting ? 'tile-zoom-backdrop-out' : 'tile-zoom-backdrop-in'
      }`}
      onClick={handleCloseEarly}
      role="dialog"
      aria-modal="true"
      aria-label="Vergrößerte Detailansicht des aufgedeckten Feldes"
    >
      {/* Maximized gold-framed crop of the exact revealed tile */}
      <div
        className={`relative flex items-center justify-center ${
          exiting ? 'tile-zoom-card-out' : 'tile-zoom-card-in'
        }`}
        style={{
          aspectRatio: `${aspectRatio}`,
          maxHeight: isTvMode ? '80dvh' : '64dvh',
          maxWidth: isTvMode ? '88vw' : '90vw',
          height: isTvMode ? '80dvh' : undefined,
          width: isTvMode ? undefined : '100%',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <GoldFrame className="h-full w-full">
          <div className="relative h-full w-full overflow-hidden bg-[#1a120f]">
            <img
              src={painting.imageUrl}
              alt={`Nahansicht Feld ${tileIndex + 1}`}
              referrerPolicy="no-referrer"
              draggable={false}
              className="pointer-events-none absolute select-none"
              style={{
                width: `${gridSize * 100}%`,
                height: `${gridSize * 100}%`,
                maxWidth: 'none',
                left: `${-col * 100}%`,
                top: `${-row * 100}%`,
              }}
            />
            {/* Subtle warm antique inner vignette */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 shadow-[inset_0_0_26px_rgba(12,6,3,0.4)]"
            />
          </div>
        </GoldFrame>
      </div>

      {/* Subtle antique caption, 1.5-second countdown bar & instant buzz shortcuts */}
      <div
        className="mt-4 flex w-full max-w-[520px] flex-col items-center gap-2.5"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 1.5-second visual countdown bar */}
        <div className="h-[3px] w-full max-w-[340px] overflow-hidden rounded-full bg-[#c9a14a]/22">
          <div
            key={`${painting.id}-${tileIndex}`}
            className="tile-zoom-progress h-full origin-left bg-gradient-to-r from-[#c9a14a] via-[#f5de9a] to-[#c9a14a]"
            style={{ animationDuration: `${durationMs}ms` }}
          />
        </div>

        <div className="flex w-full items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => onBuzz(0)}
            className="btn-player flex min-h-[42px] min-w-[120px] cursor-pointer items-center justify-center gap-1.5 rounded-[2px] px-3 text-xs font-semibold text-[#f4dfaa]"
          >
            <Hand className="h-3.5 w-3.5 text-[#d8b25a]" />
            <span className="truncate">{playerNames[0]}</span>
          </button>

          <button
            type="button"
            onClick={handleCloseEarly}
            className="min-h-[42px] cursor-pointer px-2 text-[11px] tracking-wide text-[#e8d49f]/80 transition-colors hover:text-[#f4dfaa] whitespace-nowrap"
          >
            Übersicht
          </button>

          <button
            type="button"
            onClick={() => onBuzz(1)}
            className="btn-player-emerald flex min-h-[42px] min-w-[120px] cursor-pointer items-center justify-center gap-1.5 rounded-[2px] px-3 text-xs font-semibold text-[#f4dfaa]"
          >
            <Hand className="h-3.5 w-3.5 text-[#d8b25a]" />
            <span className="truncate">{playerNames[1]}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
