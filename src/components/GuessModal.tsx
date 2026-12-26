import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Mic, MicOff, X } from 'lucide-react';
import {
  POINTS_ARTIST,
  POINTS_DESCRIPTION,
  POINTS_TITLE,
  POINTS_WRONG,
} from '../utils/matching';

type MicTarget = 'smart' | 'artist' | 'title' | 'description';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionErrorEventLike {
  error: string;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

function cleanSpoken(text: string): string {
  return text.replace(/[.!?]+$/g, '').trim();
}

interface GuessModalProps {
  playerIndex: 0 | 1;
  playerName: string;
  revealedCount: number;
  totalTiles: number;
  submitting: boolean;
  submitError: string | null;
  onSubmit: (artistGuess: string, titleGuess: string, descriptionGuess: string) => Promise<void>;
  onCancel: () => void;
}

export const GuessModal: React.FC<GuessModalProps> = ({
  playerIndex,
  playerName,
  revealedCount,
  totalTiles,
  submitting,
  submitError,
  onSubmit,
  onCancel,
}) => {
  const [artistValue, setArtistValue] = useState('');
  const [titleValue, setTitleValue] = useState('');
  const [descriptionValue, setDescriptionValue] = useState('');
  const [listeningTarget, setListeningTarget] = useState<MicTarget | null>(null);
  const [interimText, setInterimText] = useState('');
  const [micError, setMicError] = useState<string | null>(null);

  const artistRef = useRef<HTMLInputElement>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const speechSupported = getSpeechRecognitionCtor() !== null;

  const stopListening = useCallback(() => {
    const rec = recognitionRef.current;
    recognitionRef.current = null;
    if (rec) {
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      try {
        rec.abort();
      } catch {
        // Ignore abort errors
      }
    }
    setListeningTarget(null);
    setInterimText('');
  }, []);

  const applyTranscript = useCallback((rawText: string, target: MicTarget) => {
    const text = cleanSpoken(rawText);
    if (!text) return;

    if (target === 'artist') {
      setArtistValue(text);
      return;
    }
    if (target === 'title') {
      setTitleValue(text);
      return;
    }
    if (target === 'description') {
      setDescriptionValue((prev) => (prev.trim() ? `${prev.trim()} ${text}` : text));
      return;
    }

    // Smart parsing for spoken phrases:
    // 1. "Die Nachtwache von Rembrandt" -> title + artist
    const byMatch = text.match(/^(.+?)\s+(?:von|by)\s+(.+)$/i);
    if (byMatch) {
      setTitleValue(byMatch[1].trim());
      setArtistValue(byMatch[2].trim());
      return;
    }

    // 2. Longer sentence (>= 5 words) -> treat as image description (+5 points via AI web search)
    const wordCount = text.split(/\s+/).filter(Boolean).length;
    if (wordCount >= 5) {
      setDescriptionValue((prev) => (prev.trim() ? `${prev.trim()} ${text}` : text));
      return;
    }

    // 3. Short phrase -> artist (evaluator also cross-checks title if only one field is filled)
    setArtistValue((prevArtist) => {
      if (!prevArtist.trim()) return text;
      setTitleValue((prevTitle) => (!prevTitle.trim() ? text : prevTitle));
      return prevArtist;
    });
  }, []);

  const startListening = useCallback(
    (target: MicTarget) => {
      if (submitting) return;
      setMicError(null);

      if (listeningTarget === target) {
        stopListening();
        return;
      }

      stopListening();

      const Ctor = getSpeechRecognitionCtor();
      if (!Ctor) {
        setMicError('Spracheingabe wird in diesem Browser nicht unterstützt – bitte eintippen.');
        return;
      }

      try {
        const rec = new Ctor();
        rec.lang = 'de-DE';
        rec.continuous = false;
        rec.interimResults = true;
        rec.maxAlternatives = 1;

        rec.onresult = (event) => {
          let finalChunk = '';
          let interimChunk = '';
          for (let i = event.resultIndex; i < event.results.length; i++) {
            const res = event.results[i];
            const phrase = res[0]?.transcript ?? '';
            if (res.isFinal) {
              finalChunk += phrase;
            } else {
              interimChunk += phrase;
            }
          }
          if (interimChunk) {
            setInterimText(interimChunk.trim());
          }
          if (finalChunk.trim()) {
            applyTranscript(finalChunk, target);
            setInterimText('');
          }
        };

        rec.onerror = (event) => {
          if (event.error === 'no-speech') {
            setMicError('Keine Sprache erkannt – bitte erneut versuchen.');
          } else if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
            setMicError('Mikrofonzugriff blockiert – bitte freigeben oder eintippen.');
          } else if (event.error !== 'aborted') {
            setMicError('Mikrofon konnte nicht gestartet werden – bitte eintippen.');
          }
          setListeningTarget(null);
          setInterimText('');
          recognitionRef.current = null;
        };

        rec.onend = () => {
          setListeningTarget(null);
          setInterimText('');
          recognitionRef.current = null;
        };

        recognitionRef.current = rec;
        setListeningTarget(target);
        rec.start();
      } catch {
        setMicError('Mikrofon konnte nicht gestartet werden – bitte eintippen.');
        setListeningTarget(null);
      }
    },
    [listeningTarget, stopListening, applyTranscript, submitting],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (!speechSupported) {
        artistRef.current?.focus();
      }
    }, 60);
    return () => {
      window.clearTimeout(timer);
      stopListening();
    };
  }, [speechSupported, stopListening]);

  const hasNameGuess = artistValue.trim().length > 0 || titleValue.trim().length > 0;
  const hasDescription = descriptionValue.trim().length >= 8;
  const canSubmit = !submitting && (hasNameGuess || hasDescription);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    stopListening();
    void onSubmit(artistValue, titleValue, descriptionValue);
  };

  const handleCancel = () => {
    if (submitting) return;
    stopListening();
    onCancel();
  };

  const accentLabel = playerIndex === 0 ? 'text-[#6e1f1c]' : 'text-[#1e4731]';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#120b09]/82 p-3 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="guess-dialog-title"
    >
      <form
        onSubmit={handleSubmit}
        className="parchment-panel animate-plaque-rise antique-scroll relative max-h-[94dvh] w-full max-w-[420px] overflow-y-auto rounded-[3px] px-5 py-4 text-[#1e1612]"
      >
        <button
          type="button"
          onClick={handleCancel}
          disabled={submitting}
          aria-label="Eingabe abbrechen"
          className="absolute top-3 right-3 flex h-9 w-9 cursor-pointer items-center justify-center rounded-full text-[#524338] transition-colors hover:bg-[#1e1612]/10 hover:text-[#1e1612] disabled:opacity-40"
        >
          <X className="h-4 w-4" />
        </button>

        <p className={`text-xs font-medium tracking-wider ${accentLabel} tabular-nums`}>
          {playerName} · {revealedCount} von {totalTiles} Feldern
        </p>

        <h2
          id="guess-dialog-title"
          className="font-display mt-0.5 text-lg font-semibold tracking-wide text-[#1e1612]"
        >
          Ihre Lösung
        </h2>

        <p className="mt-1 text-[11px] leading-relaxed text-[#524338] tabular-nums">
          Maler <strong className="text-[#245136]">+{POINTS_ARTIST}</strong> · Titel{' '}
          <strong className="text-[#245136]">+{POINTS_TITLE}</strong> · Beschreibung{' '}
          <strong className="text-[#245136]">+{POINTS_DESCRIPTION}</strong> · Fehler{' '}
          <strong className="text-[#6e1f1c]">{POINTS_WRONG}</strong>
        </p>

        {/* Smart voice input button */}
        <div className="mt-2.5">
          <button
            type="button"
            disabled={submitting}
            onClick={() => startListening('smart')}
            className={`flex min-h-[42px] w-full cursor-pointer items-center justify-center gap-2 rounded-[2px] border px-3 py-2 text-xs font-semibold tracking-wide transition-colors disabled:opacity-50 ${
              listeningTarget === 'smart'
                ? 'border-[#6e1f1c] bg-[#6e1f1c] text-[#f9eed6]'
                : 'border-[#85611b]/65 bg-[#e9dac0] text-[#2c1f14] hover:bg-[#e1cda9]'
            }`}
          >
            {listeningTarget === 'smart' ? (
              <>
                <MicOff className="h-4 w-4 shrink-0" />
                <span>Höre zu … tippen zum Beenden</span>
              </>
            ) : (
              <>
                <Mic className="h-4 w-4 shrink-0 text-[#6e1f1c]" />
                <span>Per Mikrofon einsprechen</span>
              </>
            )}
          </button>

          {interimText && (
            <p className="mt-1 text-center text-[11px] italic text-[#524338]">„{interimText} …“</p>
          )}
          {micError && (
            <p className="mt-1 text-center text-[11px] text-[#6e1f1c]" role="status">
              {micError}
            </p>
          )}
        </div>

        <div className="mt-2.5 space-y-2">
          {/* Artist input */}
          <div>
            <span className="mb-0.5 flex items-baseline justify-between text-xs font-semibold text-[#3b2919]">
              <label htmlFor="guess-artist-input">Maler</label>
              <span className="text-[10px] font-normal text-[#5e4d3f] tabular-nums">
                +{POINTS_ARTIST} Punkte
              </span>
            </span>
            <div className="flex gap-1.5">
              <input
                ref={artistRef}
                id="guess-artist-input"
                type="text"
                disabled={submitting}
                value={artistValue}
                onChange={(e) => setArtistValue(e.target.value)}
                placeholder="z. B. Rembrandt, Monet …"
                autoComplete="off"
                autoCapitalize="words"
                className="min-w-0 flex-1 rounded-[2px] border border-[#85611b]/60 bg-[#fcf8ee] px-3 py-2 font-body text-sm text-[#1e1612] placeholder-[#827162] shadow-inner focus:border-[#6b4b12] focus:outline-none focus:ring-2 focus:ring-[#c9a14a]/45 disabled:opacity-60"
              />
              <button
                type="button"
                disabled={submitting}
                onClick={() => startListening('artist')}
                aria-label="Maler per Mikrofon einsprechen"
                className={`flex min-h-[40px] w-[40px] shrink-0 cursor-pointer items-center justify-center rounded-[2px] border transition-colors ${
                  listeningTarget === 'artist'
                    ? 'border-[#6e1f1c] bg-[#6e1f1c] text-[#f9eed6]'
                    : 'border-[#85611b]/60 bg-[#fcf8ee] text-[#524338] hover:border-[#6b4b12] hover:text-[#1e1612]'
                }`}
              >
                {listeningTarget === 'artist' ? (
                  <MicOff className="h-4 w-4" />
                ) : (
                  <Mic className="h-4 w-4" />
                )}
              </button>
            </div>
          </div>

          {/* Title input */}
          <div>
            <span className="mb-0.5 flex items-baseline justify-between text-xs font-semibold text-[#3b2919]">
              <label htmlFor="guess-title-input">Titel des Gemäldes</label>
              <span className="text-[10px] font-normal text-[#5e4d3f] tabular-nums">
                +{POINTS_TITLE} Punkte
              </span>
            </span>
            <div className="flex gap-1.5">
              <input
                id="guess-title-input"
                type="text"
                disabled={submitting}
                value={titleValue}
                onChange={(e) => setTitleValue(e.target.value)}
                placeholder="z. B. Die Nachtwache …"
                autoComplete="off"
                autoCapitalize="sentences"
                className="min-w-0 flex-1 rounded-[2px] border border-[#85611b]/60 bg-[#fcf8ee] px-3 py-2 font-body text-sm text-[#1e1612] placeholder-[#827162] shadow-inner focus:border-[#6b4b12] focus:outline-none focus:ring-2 focus:ring-[#c9a14a]/45 disabled:opacity-60"
              />
              <button
                type="button"
                disabled={submitting}
                onClick={() => startListening('title')}
                aria-label="Titel per Mikrofon einsprechen"
                className={`flex min-h-[40px] w-[40px] shrink-0 cursor-pointer items-center justify-center rounded-[2px] border transition-colors ${
                  listeningTarget === 'title'
                    ? 'border-[#6e1f1c] bg-[#6e1f1c] text-[#f9eed6]'
                    : 'border-[#85611b]/60 bg-[#fcf8ee] text-[#524338] hover:border-[#6b4b12] hover:text-[#1e1612]'
                }`}
              >
                {listeningTarget === 'title' ? (
                  <MicOff className="h-4 w-4" />
                ) : (
                  <Mic className="h-4 w-4" />
                )}
              </button>
            </div>
          </div>

          {/* Description fallback input (checked via AI + Google Search for +5 points) */}
          <div className="border-t border-[#85611b]/25 pt-2">
            <span className="mb-0.5 flex items-baseline justify-between text-xs font-semibold text-[#3b2919]">
              <label htmlFor="guess-description-input">Oder Bild beschreiben (KI-Suche)</label>
              <span className="text-[10px] font-normal text-[#5e4d3f] tabular-nums">
                +{POINTS_DESCRIPTION} Punkte
              </span>
            </span>
            <div className="flex items-start gap-1.5">
              <textarea
                id="guess-description-input"
                rows={2}
                disabled={submitting}
                value={descriptionValue}
                onChange={(e) => setDescriptionValue(e.target.value)}
                placeholder="z. B. Frau mit blauem Turban und Perlenohrring vor dunklem Grund …"
                className="min-w-0 flex-1 resize-none rounded-[2px] border border-[#85611b]/60 bg-[#fcf8ee] px-3 py-2 font-body text-xs leading-relaxed text-[#1e1612] placeholder-[#827162] shadow-inner focus:border-[#6b4b12] focus:outline-none focus:ring-2 focus:ring-[#c9a14a]/45 disabled:opacity-60"
              />
              <button
                type="button"
                disabled={submitting}
                onClick={() => startListening('description')}
                aria-label="Bildbeschreibung per Mikrofon einsprechen"
                className={`flex min-h-[40px] w-[40px] shrink-0 cursor-pointer items-center justify-center rounded-[2px] border transition-colors ${
                  listeningTarget === 'description'
                    ? 'border-[#6e1f1c] bg-[#6e1f1c] text-[#f9eed6]'
                    : 'border-[#85611b]/60 bg-[#fcf8ee] text-[#524338] hover:border-[#6b4b12] hover:text-[#1e1612]'
                }`}
              >
                {listeningTarget === 'description' ? (
                  <MicOff className="h-4 w-4" />
                ) : (
                  <Mic className="h-4 w-4" />
                )}
              </button>
            </div>
            {!hasNameGuess && descriptionValue.trim().length > 0 && descriptionValue.trim().length < 8 && (
              <p className="mt-1 text-[10px] text-[#6e1f1c]">
                Bitte mindestens 8 Zeichen beschreiben.
              </p>
            )}
          </div>
        </div>

        {submitError && (
          <p className="mt-2 rounded-[2px] border border-[#6e1f1c]/35 bg-[#6e1f1c]/10 px-2.5 py-1.5 text-[11px] text-[#6e1f1c]" role="alert">
            {submitError}
          </p>
        )}

        <div className="mt-3.5 flex flex-col gap-1.5">
          <button
            type="submit"
            disabled={!canSubmit}
            className="btn-gold font-display flex min-h-[46px] w-full cursor-pointer items-center justify-center gap-2 rounded-[2px] px-4 py-2.5 text-sm font-semibold tracking-wider whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6b4b12]"
          >
            {submitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>KI sucht im Internet …</span>
              </>
            ) : (
              <span>
                {!hasNameGuess && hasDescription ? 'Beschreibung prüfen' : 'Antwort prüfen'}
              </span>
            )}
          </button>

          <button
            type="button"
            disabled={submitting}
            onClick={handleCancel}
            className="min-h-[36px] w-full cursor-pointer rounded-[2px] px-3 py-1 text-xs font-medium text-[#524338] transition-colors hover:bg-[#1e1612]/5 hover:text-[#1e1612] disabled:opacity-40 whitespace-nowrap"
          >
            Zurück zum Gemälde
          </button>
        </div>
      </form>
    </div>
  );
};
