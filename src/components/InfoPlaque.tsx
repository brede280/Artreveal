import React from 'react';
import { Check, ExternalLink, Minus, X as XIcon } from 'lucide-react';
import { Painting } from '../data/paintings';
import { getSourceLabel } from '../services/artCollection';
import { SplitGuessEvaluation } from '../utils/matching';

export interface RoundOutcome {
  painting: Painting;
  playerIndex: 0 | 1 | null;
  playerName: string | null;
  evaluation: SplitGuessEvaluation | null;
  delta: number;
  revealedCount: number;
  totalTiles: number;
}

interface InfoPlaqueProps {
  outcome: RoundOutcome;
  isTv?: boolean;
}

function formatDelta(n: number): string {
  return n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : '0';
}

export const InfoPlaque: React.FC<InfoPlaqueProps> = ({ outcome, isTv = false }) => {
  const { painting, playerName, evaluation, delta, revealedCount, totalTiles } = outcome;

  let statusColor = 'text-[#524338]';
  let statusBorder = 'border-[#85611b]/30';
  let statusText = 'Aufgelöst · Keine Punkte vergeben';
  let StatusIcon = Minus;

  if (playerName !== null && evaluation !== null) {
    if (delta > 0) {
      statusColor = 'text-[#1e4d32]';
      statusBorder = 'border-[#245136]/35';
      statusText = `${playerName}: ${formatDelta(delta)} Punkte`;
      StatusIcon = Check;
    } else if (delta < 0) {
      statusColor = 'text-[#6e1f1c]';
      statusBorder = 'border-[#6e1f1c]/35';
      statusText = `${playerName}: ${formatDelta(delta)} Punkte`;
      StatusIcon = XIcon;
    } else {
      statusColor = 'text-[#5c4314]';
      statusBorder = 'border-[#85611b]/40';
      statusText = `${playerName}: 0 Punkte`;
      StatusIcon = Minus;
    }
  }

  return (
    <div
      className={`parchment-panel animate-plaque-rise antique-scroll flex min-h-0 flex-col overflow-y-auto rounded-[3px] text-[#1e1612] ${
        isTv ? 'max-h-full px-6 py-5' : 'flex-1 px-4 py-3'
      }`}
    >
      {/* Outcome line with exact per-field point breakdown */}
      <div
        className={`flex items-start gap-2.5 border-b ${statusBorder} ${statusColor} ${
          isTv ? 'pb-3 text-sm font-semibold' : 'pb-2 text-xs font-semibold'
        }`}
      >
        <StatusIcon
          className={`mt-0.5 shrink-0 ${isTv ? 'h-4 w-4' : 'h-3.5 w-3.5'}`}
          strokeWidth={2.5}
        />
        <div className="min-w-0 flex-1 leading-snug">
          <span className="tabular-nums">{statusText}</span>
          {evaluation && (
            <span
              className={`mt-0.5 block font-normal text-[#4a3a2f] tabular-nums ${
                isTv ? 'text-xs' : 'text-[11px]'
              }`}
            >
              {evaluation.summary} · nach {revealedCount}/{totalTiles} Feldern
            </span>
          )}
          {evaluation?.descriptionReason && (
            <span
              className={`mt-1 block font-normal italic text-[#3b2919] ${
                isTv ? 'text-xs' : 'text-[11px]'
              }`}
            >
              KI-Prüfung: {evaluation.descriptionReason}
            </span>
          )}
          {evaluation?.descriptionSources && evaluation.descriptionSources.length > 0 && (
            <span
              className={`mt-1.5 flex flex-wrap gap-x-3 gap-y-1 font-normal ${
                isTv ? 'text-[11px]' : 'text-[10px]'
              }`}
            >
              {evaluation.descriptionSources.map((src) => (
                <a
                  key={src.url}
                  href={src.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-0.5 text-[#5e4214] underline decoration-[#85611b]/50 hover:text-[#1e1612]"
                >
                  <span className="max-w-[180px] truncate">{src.title || 'Quelle'}</span>
                  <ExternalLink className="h-2.5 w-2.5 shrink-0" />
                </a>
              ))}
            </span>
          )}
        </div>
      </div>

      {/* Artwork title & artist */}
      <div className={isTv ? 'mt-4' : 'mt-2'}>
        <h2
          className={`font-display leading-snug font-bold text-[#1e1612] ${
            isTv ? 'text-2xl' : 'text-[15px]'
          }`}
        >
          {painting.title}
        </h2>
        <p
          className={`font-serif-title mt-0.5 font-semibold italic text-[#3b2919] ${
            isTv ? 'text-xl' : 'text-[15px]'
          }`}
        >
          {painting.artist}
          {painting.artistYears && (
            <span className="ml-1.5 font-normal not-italic text-[#655243]">
              ({painting.artistYears})
            </span>
          )}
        </p>

        <p
          className={`mt-1.5 leading-relaxed text-[#5e4d3f] tabular-nums ${
            isTv ? 'text-xs' : 'text-[11px]'
          }`}
        >
          <span>{painting.year}</span>
          <span aria-hidden="true" className="mx-1.5 text-[#a08142]">
            ·
          </span>
          <span>{painting.epoch}</span>
          <span aria-hidden="true" className="mx-1.5 text-[#a08142]">
            ·
          </span>
          <span>{painting.location}</span>
        </p>
      </div>

      {/* Compressed epoch & content curatorial note */}
      <div
        className={`border-t border-[#85611b]/25 text-[#2c2119] ${
          isTv
            ? 'mt-4 space-y-2.5 pt-3.5 text-[14px] leading-relaxed'
            : 'mt-2 space-y-1.5 pt-2 text-[12px] leading-relaxed'
        }`}
      >
        <p>
          <span className="font-semibold text-[#4a330a]">Epoche: </span>
          {painting.epochInfo}
        </p>
        <p>
          <span className="font-semibold text-[#4a330a]">Inhalt: </span>
          {painting.contentInfo}
        </p>
        <p className={`pt-1 text-[#756252] ${isTv ? 'text-xs' : 'text-[10px]'}`}>
          Sammlung: {getSourceLabel(painting.source)}
        </p>
      </div>
    </div>
  );
};
