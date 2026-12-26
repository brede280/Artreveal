import React, { useEffect, useState } from 'react';
import { Image as ImageIcon } from 'lucide-react';
import { Painting } from '../data/paintings';

interface RevealCanvasProps {
  painting: Painting;
  gridSize: number;
  revealedTiles: Set<number>;
  fullyRevealed: boolean;
  onAspectRatio?: (ratio: number) => void;
  onImageError?: () => void;
}

/**
 * Displays the artwork beneath a fine grid (6×6, 8×8, or 10×10) of antique velvet shutters.
 * Automatically adapts to the painting's natural aspect ratio (portrait or landscape)
 * so wide masterpieces like "Die Nachtwache" or "Die Geburt der Venus" are never cropped.
 */
export const RevealCanvas: React.FC<RevealCanvasProps> = ({
  painting,
  gridSize,
  revealedTiles,
  fullyRevealed,
  onAspectRatio,
  onImageError,
}) => {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [painting.id, painting.imageUrl]);

  const totalTiles = gridSize * gridSize;
  const tiles = Array.from({ length: totalTiles }, (_, index) => index);
  const showDiamond = gridSize <= 8;

  const handleLoad = (e: React.SyntheticEvent<HTMLImageElement>) => {
    const img = e.currentTarget;
    if (img.naturalWidth > 0 && img.naturalHeight > 0 && onAspectRatio) {
      const ratio = img.naturalWidth / img.naturalHeight;
      // Keep frame aesthetically balanced inside the 9:16 portrait salon
      const clamped = Math.max(0.65, Math.min(1.58, ratio));
      onAspectRatio(clamped);
    }
  };

  const handleError = () => {
    setImgFailed(true);
    onImageError?.();
  };

  return (
    <div className="relative h-full w-full overflow-hidden bg-[#1a120f]">
      {imgFailed ? (
        <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-[#34201c] via-[#1f1411] to-[#120b09] p-5 text-center">
          <ImageIcon className="mb-2.5 h-9 w-9 text-[#c9a14a]/70" strokeWidth={1.3} />
          <p className="font-display text-xs tracking-wide text-[#f0d78c]">
            Bild wird nachgeladen …
          </p>
        </div>
      ) : (
        <img
          src={painting.imageUrl}
          alt={fullyRevealed ? `${painting.title} von ${painting.artist}` : 'Verdecktes Meisterwerk'}
          referrerPolicy="no-referrer"
          draggable={false}
          onLoad={handleLoad}
          onError={handleError}
          className="h-full w-full select-none object-cover"
        />
      )}

      {/* Subtle warm antique vignette inside the rabbet */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 shadow-[inset_0_0_22px_rgba(12,6,3,0.48)]"
      />

      {/* Fine progressive reveal shutter grid */}
      <div
        className="pointer-events-none absolute inset-0 grid"
        style={{
          gridTemplateColumns: `repeat(${gridSize}, minmax(0, 1fr))`,
          gridTemplateRows: `repeat(${gridSize}, minmax(0, 1fr))`,
        }}
      >
        {tiles.map((tileIndex) => {
          const isOpen = fullyRevealed || revealedTiles.has(tileIndex);
          const row = Math.floor(tileIndex / gridSize);
          const col = tileIndex % gridSize;
          // Diagonal sweep when opening the remaining tiles on reveal
          const waveDelay =
            fullyRevealed && !revealedTiles.has(tileIndex)
              ? Math.min((row + col) * 26, 460)
              : 0;

          return (
            <div
              key={`${painting.id}-${gridSize}-${tileIndex}`}
              className={`cover-tile relative flex items-center justify-center ${
                isOpen ? 'cover-tile-revealed' : ''
              }`}
              style={{
                transitionDelay: `${waveDelay}ms`,
              }}
            >
              {showDiamond && (
                <svg
                  viewBox="0 0 24 24"
                  aria-hidden="true"
                  className={`${
                    gridSize <= 6 ? 'h-3 w-3' : 'h-2 w-2'
                  } text-[#c9a14a]/28`}
                >
                  <path
                    d="M12 3L19 12L12 21L5 12Z"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.4"
                  />
                </svg>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
