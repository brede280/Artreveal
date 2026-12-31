import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Eye,
  Hand,
  Home,
  Layers,
  Loader2,
  Maximize2,
  Minimize2,
  Monitor,
  RotateCcw,
  Smartphone,
  Trophy,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { GoldFrame } from './components/GoldFrame';
import { GuessModal } from './components/GuessModal';
import { InfoPlaque, RoundOutcome } from './components/InfoPlaque';
import { RevealCanvas } from './components/RevealCanvas';
import { TileZoomOverlay } from './components/TileZoomOverlay';
import {
  CURATED_PAINTINGS,
  DEFAULT_GRID_SIZE,
  GRID_OPTIONS,
  GridSize,
  Painting,
} from './data/paintings';
import {
  buildGameDeck,
  clearSeenPaintings,
  CollectionMode,
  loadSeenPaintingIds,
  markPaintingSeen,
  preloadPaintingImage,
} from './services/artCollection';
import { salonAudio } from './utils/audio';
import { enterFullscreen, isFullscreenActive, toggleFullscreen } from './utils/fullscreen';
import {
  evaluateSplitGuess,
  GroundingSource,
  POINTS_ARTIST,
  POINTS_DESCRIPTION,
  POINTS_TITLE,
  POINTS_WRONG,
} from './utils/matching';

type GamePhase = 'TITLE' | 'LOADING' | 'PLAYING' | 'INPUT' | 'REVEAL' | 'FINISHED';
type DisplayFormat = 'portrait' | 'tv';

const STORAGE_NAMES_KEY = 'meisterwerke_player_names_v1';
const STORAGE_FORMAT_KEY = 'meisterwerke_display_format_v1';
const ROUND_OPTIONS = [4, 6, 10, 15] as const;

function shuffle<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * Generates a tile reveal order for an N×N grid that keeps any defined focal region
 * mostly hidden until later steps so early guesses stay exciting and fair.
 */
function buildRevealOrder(painting: Painting, gridSize: number): number[] {
  const total = gridSize * gridSize;
  const outer: number[] = [];
  const center: number[] = [];
  const box = painting.focalBox ?? { x: 0.28, y: 0.24, w: 0.44, h: 0.44 };

  for (let idx = 0; idx < total; idx++) {
    const row = Math.floor(idx / gridSize);
    const col = idx % gridSize;
    const cx = (col + 0.5) / gridSize;
    const cy = (row + 0.5) / gridSize;
    const inFocal = cx >= box.x && cx <= box.x + box.w && cy >= box.y && cy <= box.y + box.h;
    if (inFocal) center.push(idx);
    else outer.push(idx);
  }

  const shuffledOuter = shuffle(outer);
  const shuffledCenter = shuffle(center);
  const insertAt = Math.max(Math.floor(total * 0.4), Math.floor(shuffledOuter.length * 0.7));
  const earlyCenter = shuffledCenter.slice(0, Math.max(1, Math.floor(shuffledCenter.length * 0.25)));
  const lateCenter = shuffledCenter.slice(earlyCenter.length);

  return [
    ...shuffledOuter.slice(0, insertAt),
    ...earlyCenter,
    ...shuffledOuter.slice(insertAt),
    ...lateCenter,
  ];
}

function loadSavedNames(): [string, string] {
  try {
    const raw = localStorage.getItem(STORAGE_NAMES_KEY);
    if (!raw) return ['Spieler 1', 'Spieler 2'];
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed) && typeof parsed[0] === 'string' && typeof parsed[1] === 'string') {
      return [parsed[0].trim() || 'Spieler 1', parsed[1].trim() || 'Spieler 2'];
    }
  } catch {
    // Ignore storage errors
  }
  return ['Spieler 1', 'Spieler 2'];
}

function loadInitialFormat(): DisplayFormat {
  if (typeof window === 'undefined') return 'portrait';
  const param = new URLSearchParams(window.location.search).get('format');
  if (param === 'tv' || param === '16:9' || param === 'landscape') return 'tv';
  if (param === 'portrait' || param === '9:16') return 'portrait';
  try {
    const saved = localStorage.getItem(STORAGE_FORMAT_KEY);
    if (saved === 'tv' || saved === 'portrait') return saved;
  } catch {
    // Ignore storage errors
  }
  return window.innerWidth > window.innerHeight * 1.15 ? 'tv' : 'portrait';
}

function formatScore(score: number): string {
  return score > 0 ? `+${score}` : score < 0 ? `−${Math.abs(score)}` : '0';
}

export default function App() {
  const [phase, setPhase] = useState<GamePhase>('TITLE');
  const [displayFormat, setDisplayFormat] = useState<DisplayFormat>(loadInitialFormat);
  const [autoZoom, setAutoZoom] = useState<boolean>(true);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);

  const [playerNames, setPlayerNames] = useState<[string, string]>(loadSavedNames);
  const [collectionMode, setCollectionMode] = useState<CollectionMode>('mixed');
  const [gridSize, setGridSize] = useState<GridSize>(DEFAULT_GRID_SIZE);
  const [roundTarget, setRoundTarget] = useState<number>(6);
  const [seenCount, setSeenCount] = useState<number>(() => loadSeenPaintingIds().size);

  const [candidates, setCandidates] = useState<Painting[]>([]);
  const [playedIds, setPlayedIds] = useState<Set<string>>(new Set());
  const sessionIdsRef = useRef<Set<string>>(new Set());
  const [currentPainting, setCurrentPainting] = useState<Painting>(CURATED_PAINTINGS[0]);
  const [currentAspect, setCurrentAspect] = useState<number>(0.75);
  const [roundNumber, setRoundNumber] = useState<number>(1);
  const [revealOrder, setRevealOrder] = useState<number[]>(() =>
    buildRevealOrder(CURATED_PAINTINGS[0], DEFAULT_GRID_SIZE),
  );
  const [revealedCount, setRevealedCount] = useState<number>(0);
  const [zoomedTileIndex, setZoomedTileIndex] = useState<number | null>(null);
  const [activePlayer, setActivePlayer] = useState<0 | 1 | null>(null);
  const [scores, setScores] = useState<[number, number]>([0, 0]);
  const [history, setHistory] = useState<RoundOutcome[]>([]);
  const [currentOutcome, setCurrentOutcome] = useState<RoundOutcome | null>(null);
  const [zoomed, setZoomed] = useState<boolean>(false);
  const [muted, setMuted] = useState<boolean>(false);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [guessSubmitting, setGuessSubmitting] = useState<boolean>(false);
  const [guessSubmitError, setGuessSubmitError] = useState<string | null>(null);

  const isTv = displayFormat === 'tv';
  const totalTiles = gridSize * gridSize;

  // Keep fullscreen state synced & try entering fullscreen on first user gesture
  useEffect(() => {
    const syncFs = () => setIsFullscreen(isFullscreenActive());
    document.addEventListener('fullscreenchange', syncFs);
    document.addEventListener('webkitfullscreenchange', syncFs);
    syncFs();

    const enterOnFirstGesture = () => {
      void enterFullscreen();
    };
    window.addEventListener('pointerdown', enterOnFirstGesture, { once: true });

    return () => {
      document.removeEventListener('fullscreenchange', syncFs);
      document.removeEventListener('webkitfullscreenchange', syncFs);
      window.removeEventListener('pointerdown', enterOnFirstGesture);
    };
  }, []);

  const setFormat = (fmt: DisplayFormat) => {
    setDisplayFormat(fmt);
    try {
      localStorage.setItem(STORAGE_FORMAT_KEY, fmt);
    } catch {
      // Ignore storage errors
    }
  };

  const revealedTiles = useMemo(() => {
    const set = new Set<number>();
    for (let i = 0; i < revealedCount; i++) {
      if (revealOrder[i] !== undefined) set.add(revealOrder[i]);
    }
    return set;
  }, [revealOrder, revealedCount]);

  // Preload upcoming painting image quietly while the current round runs
  useEffect(() => {
    if (phase !== 'PLAYING' && phase !== 'REVEAL') return;
    const next = candidates.find((p) => !playedIds.has(p.id) && p.id !== currentPainting.id);
    if (next?.imageUrl) {
      void preloadPaintingImage(next.imageUrl, 5000);
    }
  }, [phase, candidates, playedIds, currentPainting.id]);

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    salonAudio.setMuted(next);
  };

  const pickNextPlayablePainting = useCallback(
    (pool: Painting[], alreadyPlayed: Set<string>): Painting => {
      const remaining = pool.filter((p) => !alreadyPlayed.has(p.id) && p.imageUrl);
      if (remaining.length > 0) return remaining[0];
      const localFallback = CURATED_PAINTINGS.filter(
        (p) => p.source === 'local' && !alreadyPlayed.has(p.id),
      );
      if (localFallback.length > 0) return localFallback[0];
      return CURATED_PAINTINGS[0];
    },
    [],
  );

  const startGame = useCallback(async () => {
    void enterFullscreen();
    const cleanNames: [string, string] = [
      playerNames[0].trim() || 'Spieler 1',
      playerNames[1].trim() || 'Spieler 2',
    ];
    setPlayerNames(cleanNames);
    try {
      localStorage.setItem(STORAGE_NAMES_KEY, JSON.stringify(cleanNames));
    } catch {
      // Ignore storage errors
    }

    setPhase('LOADING');
    setStatusNote(
      collectionMode === 'modern'
        ? 'Suche moderne Meisterwerke & offene Museumssammlungen …'
        : collectionMode === 'classics'
          ? 'Suche ungespielte Klassiker & offene Museen …'
          : 'Mische neue Klassiker, moderne Kunst & offene Museen …',
    );

    const excludePrevious = new Set<string>(sessionIdsRef.current);
    const deck = await buildGameDeck(collectionMode, roundTarget, excludePrevious);
    const used = new Set<string>();
    const first = deck[0] ?? CURATED_PAINTINGS[0];
    used.add(first.id);
    sessionIdsRef.current = used;
    markPaintingSeen(first.id);
    setSeenCount(loadSeenPaintingIds().size);

    setCandidates(deck);
    setPlayedIds(used);
    setCurrentPainting(first);
    setCurrentAspect(0.75);
    setRoundNumber(1);
    setRevealOrder(buildRevealOrder(first, gridSize));
    setRevealedCount(0);
    setZoomedTileIndex(null);
    setActivePlayer(null);
    setScores([0, 0]);
    setHistory([]);
    setCurrentOutcome(null);
    setZoomed(false);
    setStatusNote(null);
    setPhase('PLAYING');
    salonAudio.playReveal();
  }, [playerNames, collectionMode, roundTarget, gridSize]);

  // If an online image fails to load mid-round, seamlessly swap to the next valid painting
  const handleImageBroken = useCallback(() => {
    if (phase !== 'PLAYING') return;
    const alt = candidates.find(
      (p) => !playedIds.has(p.id) && p.id !== currentPainting.id && p.imageUrl,
    );
    const fallback =
      alt ??
      CURATED_PAINTINGS.find((p) => p.source === 'local' && !playedIds.has(p.id)) ??
      CURATED_PAINTINGS[0];
    if (fallback.id === currentPainting.id) return;

    markPaintingSeen(fallback.id);
    setSeenCount(loadSeenPaintingIds().size);
    setPlayedIds((prev) => {
      const next = new Set(prev);
      next.add(fallback.id);
      sessionIdsRef.current = next;
      return next;
    });
    setCurrentPainting(fallback);
    setCurrentAspect(0.75);
    setRevealOrder(buildRevealOrder(fallback, gridSize));
    setRevealedCount(0);
    setZoomedTileIndex(null);
  }, [phase, candidates, playedIds, currentPainting.id, gridSize]);

  const handleRevealStep = useCallback(
    (step: number) => {
      if (phase !== 'PLAYING') return;
      if (revealedCount < totalTiles) {
        const nextTile = revealOrder[revealedCount];
        setRevealedCount((c) => Math.min(c + step, totalTiles));
        salonAudio.playReveal();
        // Trigger dramatic 1.5-second fullscreen tile zoom whenever a single tile is revealed
        if (step === 1 && autoZoom && nextTile !== undefined) {
          setZoomedTileIndex(nextTile);
        }
      } else {
        setZoomedTileIndex(null);
        const outcome: RoundOutcome = {
          painting: currentPainting,
          playerIndex: null,
          playerName: null,
          evaluation: null,
          delta: 0,
          revealedCount: totalTiles,
          totalTiles,
        };
        setCurrentOutcome(outcome);
        setHistory((prev) => [...prev, outcome]);
        setPhase('REVEAL');
        salonAudio.playShowSolution();
      }
    },
    [phase, revealedCount, totalTiles, revealOrder, autoZoom, currentPainting],
  );

  const handlePlayerBuzz = useCallback(
    (playerIdx: 0 | 1) => {
      if (phase !== 'PLAYING') return;
      setZoomedTileIndex(null);
      setGuessSubmitError(null);
      setActivePlayer(playerIdx);
      setPhase('INPUT');
      salonAudio.playBuzz();
    },
    [phase],
  );

  const handleCancelInput = useCallback(() => {
    if (phase !== 'INPUT' || guessSubmitting) return;
    setGuessSubmitError(null);
    setActivePlayer(null);
    setPhase('PLAYING');
  }, [phase, guessSubmitting]);

  const handleGuessSubmit = useCallback(
    async (artistGuess: string, titleGuess: string, descriptionGuess: string) => {
      if (activePlayer === null) return;
      setGuessSubmitError(null);

      const hasNameGuess = artistGuess.trim().length > 0 || titleGuess.trim().length > 0;
      const trimmedDesc = descriptionGuess.trim();

      let evaluation;

      if (!hasNameGuess && trimmedDesc.length >= 8) {
        setGuessSubmitting(true);
        try {
          const res = await fetch('/api/check-description', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              description: trimmedDesc,
              targetTitle: currentPainting.title,
              targetArtist: currentPainting.artist,
              targetYear: currentPainting.year,
            }),
          });
          const data = (await res.json()) as {
            matched?: boolean;
            guessedWork?: string;
            reason?: string;
            sources?: GroundingSource[];
            error?: string;
          };
          if (!res.ok || typeof data.matched !== 'boolean') {
            setGuessSubmitError(
              data.error || 'Die KI-Bildsuche konnte die Beschreibung nicht prüfen.',
            );
            setGuessSubmitting(false);
            return;
          }
          const delta = data.matched ? POINTS_DESCRIPTION : POINTS_WRONG;
          evaluation = {
            artistInput: '',
            titleInput: '',
            descriptionInput: trimmedDesc,
            artistCorrect: null,
            titleCorrect: null,
            descriptionCorrect: data.matched,
            descriptionReason: data.reason,
            descriptionGuessedWork: data.guessedWork,
            descriptionSources: data.sources,
            artistDelta: 0,
            titleDelta: 0,
            descriptionDelta: delta,
            totalDelta: delta,
            summary: data.matched
              ? `Beschreibung erkannt (+${POINTS_DESCRIPTION})`
              : `Beschreibung nicht eindeutig (${POINTS_WRONG})`,
          };
        } catch {
          setGuessSubmitError('Keine Verbindung zur KI-Bildsuche. Bitte erneut versuchen.');
          setGuessSubmitting(false);
          return;
        }
        setGuessSubmitting(false);
      } else {
        evaluation = evaluateSplitGuess(artistGuess, titleGuess, currentPainting);
      }

      setScores((prev) => {
        const next: [number, number] = [...prev];
        next[activePlayer] += evaluation.totalDelta;
        return next;
      });

      const outcome: RoundOutcome = {
        painting: currentPainting,
        playerIndex: activePlayer,
        playerName: playerNames[activePlayer],
        evaluation,
        delta: evaluation.totalDelta,
        revealedCount,
        totalTiles,
      };

      setCurrentOutcome(outcome);
      setHistory((prev) => [...prev, outcome]);
      setActivePlayer(null);
      setZoomedTileIndex(null);
      setPhase('REVEAL');

      if (evaluation.totalDelta > 0) {
        salonAudio.playCorrect();
      } else if (evaluation.totalDelta < 0) {
        salonAudio.playWrong();
      } else {
        salonAudio.playShowSolution();
      }
    },
    [activePlayer, currentPainting, playerNames, revealedCount, totalTiles],
  );

  const effectiveTotalRounds = Math.min(
    roundTarget,
    Math.max(roundNumber, candidates.length || roundTarget),
  );

  const handleNextRound = useCallback(() => {
    setZoomed(false);
    setZoomedTileIndex(null);
    if (roundNumber >= roundTarget) {
      setPhase('FINISHED');
      salonAudio.playFinale();
      return;
    }
    const nextPainting = pickNextPlayablePainting(candidates, playedIds);
    const nextUsed = new Set(playedIds);
    nextUsed.add(nextPainting.id);
    sessionIdsRef.current = nextUsed;
    markPaintingSeen(nextPainting.id);
    setSeenCount(loadSeenPaintingIds().size);

    setPlayedIds(nextUsed);
    setCurrentPainting(nextPainting);
    setCurrentAspect(0.75);
    setRoundNumber((r) => r + 1);
    setRevealOrder(buildRevealOrder(nextPainting, gridSize));
    setRevealedCount(0);
    setCurrentOutcome(null);
    setPhase('PLAYING');
    salonAudio.playReveal();
  }, [roundNumber, roundTarget, pickNextPlayablePainting, candidates, playedIds, gridSize]);

  // Keyboard shortcuts for desktop / TV remote convenience
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        if (e.key === 'Escape' && phase === 'INPUT') handleCancelInput();
        return;
      }
      if (zoomedTileIndex !== null) {
        if (e.key === 'Escape' || e.key === ' ' || e.key === 'Enter') {
          e.preventDefault();
          setZoomedTileIndex(null);
        } else if (e.key === '1') {
          handlePlayerBuzz(0);
        } else if (e.key === '2') {
          handlePlayerBuzz(1);
        }
        return;
      }
      if (zoomed && e.key === 'Escape') {
        setZoomed(false);
        return;
      }
      if (phase === 'PLAYING') {
        if (e.key === ' ' || e.key === 'ArrowRight') {
          e.preventDefault();
          handleRevealStep(e.shiftKey ? 4 : 1);
        } else if (e.key === '1') {
          handlePlayerBuzz(0);
        } else if (e.key === '2') {
          handlePlayerBuzz(1);
        }
      } else if (phase === 'REVEAL' && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault();
        handleNextRound();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    phase,
    zoomed,
    zoomedTileIndex,
    handleRevealStep,
    handlePlayerBuzz,
    handleCancelInput,
    handleNextRound,
  ]);

  const winnerIndex: 0 | 1 | 'tie' =
    scores[0] > scores[1] ? 0 : scores[1] > scores[0] ? 1 : 'tie';

  const statsFor = (idx: 0 | 1) => {
    let artistHits = 0;
    let titleHits = 0;
    let descHits = 0;
    let errors = 0;
    for (const h of history) {
      if (h.playerIndex !== idx || !h.evaluation) continue;
      if (h.evaluation.artistCorrect === true) artistHits++;
      if (h.evaluation.artistCorrect === false) errors++;
      if (h.evaluation.titleCorrect === true) titleHits++;
      if (h.evaluation.titleCorrect === false) errors++;
      if (h.evaluation.descriptionCorrect === true) descHits++;
      if (h.evaluation.descriptionCorrect === false) errors++;
    }
    return { artistHits, titleHits, descHits, errors };
  };

  const isFullyRevealed = phase === 'REVEAL';
  const allTilesOpen = revealedCount >= totalTiles;

  // Dynamic frame sizing for Portrait (9:16) vs TV Widescreen (16:9)
  const isLandscape = currentAspect > 1.05;
  const playFrameStyle: React.CSSProperties = isTv
    ? {
        aspectRatio: `${currentAspect}`,
        height: isLandscape ? 'auto' : '82dvh',
        maxHeight: '84dvh',
        maxWidth: '100%',
        width: isLandscape ? '100%' : 'auto',
      }
    : {
        aspectRatio: `${currentAspect}`,
        maxHeight: isLandscape ? '30dvh' : '44dvh',
        maxWidth: '100%',
        width: isLandscape ? '100%' : 'auto',
      };

  const revealFrameStyle: React.CSSProperties = isTv
    ? {
        aspectRatio: `${currentAspect}`,
        height: isLandscape ? 'auto' : '72dvh',
        maxHeight: '72dvh',
        maxWidth: '100%',
        width: isLandscape ? '100%' : 'auto',
      }
    : {
        aspectRatio: `${currentAspect}`,
        maxHeight: isLandscape ? '22dvh' : '25dvh',
        maxWidth: isLandscape ? '86%' : '58%',
        width: isLandscape ? '100%' : 'auto',
      };

  // Discreet floating corner icons (no navigation bars in fullscreen/TV mode)
  const CornerUtilityIcons = ({ className = '' }: { className?: string }) => (
    <div className={`flex items-center gap-1.5 ${className}`}>
      {phase !== 'TITLE' && (
        <button
          type="button"
          onClick={() => {
            setZoomedTileIndex(null);
            setPhase('TITLE');
          }}
          aria-label="Zurück zum Startbildschirm"
          className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border border-[#c9a14a]/30 bg-[#1a110f]/75 text-[#e8d49f]/85 transition-colors hover:border-[#f0d78c] hover:text-[#f4dfaa]"
        >
          <Home className="h-3.5 w-3.5" />
        </button>
      )}
      <button
        type="button"
        onClick={() => void toggleFullscreen()}
        aria-label={isFullscreen ? 'Vollbild beenden' : 'Vollbild aktivieren'}
        className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border border-[#c9a14a]/30 bg-[#1a110f]/75 text-[#e8d49f]/85 transition-colors hover:border-[#f0d78c] hover:text-[#f4dfaa]"
      >
        {isFullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
      </button>
      <button
        type="button"
        onClick={toggleMute}
        aria-label={muted ? 'Ton einschalten' : 'Ton ausschalten'}
        className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border border-[#c9a14a]/30 bg-[#1a110f]/75 text-[#e8d49f]/85 transition-colors hover:border-[#f0d78c] hover:text-[#f4dfaa]"
      >
        {muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
      </button>
    </div>
  );

  // Outer shell: edge-to-edge fullscreen in 16:9 TV mode, centered 9:16 salon in Portrait mode
  const shellClass = isTv
    ? 'stage-salon relative flex h-full w-full flex-col overflow-hidden'
    : 'stage-salon relative flex h-full w-full flex-col overflow-hidden sm:h-[min(98dvh,940px)] sm:w-auto sm:aspect-[9/16] sm:rounded-[4px] sm:border sm:border-[#c9a14a]/45 sm:shadow-[0_28px_80px_rgba(0,0,0,0.85),0_0_0_1px_rgba(0,0,0,0.7)]';

  return (
    <div
      className={`gallery-backdrop flex h-[100dvh] w-full items-center justify-center overflow-hidden ${
        isTv ? 'p-0' : 'p-0 sm:p-2'
      }`}
    >
      <main className={shellClass} aria-label="Meisterwerke Gemälde-Quiz">
        {/* Subtle inner brass hairline */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-[6px] z-20 border border-[#c9a14a]/16"
        />

        {/* Overhead museum picture-light glow */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-0 left-1/2 z-0 h-32 w-3/4 -translate-x-1/2 rounded-b-full bg-[radial-gradient(ellipse_at_top,rgba(240,215,140,0.2),transparent_72%)]"
        />

        {/* ================= TITLE SCREEN ================= */}
        {phase === 'TITLE' && (
          <section
            className={`antique-scroll relative z-10 flex h-full overflow-y-auto ${
              isTv
                ? 'flex-row items-center justify-center gap-12 px-12 pt-8 pb-[calc(76px_+_env(safe-area-inset-bottom))]'
                : 'flex-col justify-between px-5 pt-5 pb-[calc(76px_+_env(safe-area-inset-bottom))]'
            }`}
          >
            {/* Discreet corner controls (no navigation bar) */}
            <CornerUtilityIcons className="absolute top-4 right-4 z-30" />

            {/* Artwork preview + title */}
            <div
              className={`flex flex-col items-center text-center ${
                isTv ? 'w-[38%] max-w-[360px] shrink-0' : 'mt-4 mb-2'
              }`}
            >
              <div className={isTv ? 'w-[68%] max-w-[260px]' : 'w-[44%] max-w-[min(170px,21dvh)]'}>
                <GoldFrame compact={!isTv}>
                  <div className="relative aspect-[3/4] w-full overflow-hidden bg-[#1a120f]">
                    <img
                      src={CURATED_PAINTINGS[5].imageUrl}
                      alt="Vorschau: Der Kuss von Gustav Klimt"
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover"
                    />
                  </div>
                </GoldFrame>
              </div>

              <h1
                className={`font-display font-bold tracking-[0.06em] text-[#f4dfaa] ${
                  isTv ? 'mt-5 text-4xl' : 'mt-3 text-[25px]'
                }`}
              >
                Meisterwerke
              </h1>
              <div className="gold-divider my-2 w-36" />
              <p className="max-w-[330px] text-[12px] leading-relaxed text-[#e6d9be]/90 tabular-nums">
                Maler: <strong className="text-[#a8e0b7]">+{POINTS_ARTIST}</strong> · Titel:{' '}
                <strong className="text-[#a8e0b7]">+{POINTS_TITLE}</strong> · Beschr.:{' '}
                <strong className="text-[#a8e0b7]">+{POINTS_DESCRIPTION}</strong> · Fehler:{' '}
                <strong className="text-[#f0a5a2]">{POINTS_WRONG}</strong>
              </p>
            </div>

            {/* Settings & Start */}
            <div className={`shrink-0 space-y-2.5 ${isTv ? 'w-full max-w-[420px]' : 'w-full'}`}>
              {/* Format switcher: 9:16 Portrait vs 16:9 TV Landscape */}
              <div>
                <span className="mb-1 block text-[10px] font-medium text-[#e8d49f]/80">
                  Spielformat
                </span>
                <div className="grid grid-cols-2 gap-1 rounded-[2px] border border-[#c9a14a]/35 bg-[#1a110f]/80 p-0.5">
                  <button
                    type="button"
                    onClick={() => setFormat('portrait')}
                    className={`flex min-h-[38px] cursor-pointer items-center justify-center gap-1.5 rounded-[2px] px-2 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                      !isTv
                        ? 'bg-[#c9a14a] text-[#1c130a]'
                        : 'text-[#e8d49f]/80 hover:text-[#f5e7c1]'
                    }`}
                  >
                    <Smartphone className="h-3.5 w-3.5" />
                    <span>9:16 Handy</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setFormat('tv')}
                    className={`flex min-h-[38px] cursor-pointer items-center justify-center gap-1.5 rounded-[2px] px-2 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                      isTv
                        ? 'bg-[#c9a14a] text-[#1c130a]'
                        : 'text-[#e8d49f]/80 hover:text-[#f5e7c1]'
                    }`}
                  >
                    <Monitor className="h-3.5 w-3.5" />
                    <span>16:9 TV</span>
                  </button>
                </div>
              </div>

              {/* Player names */}
              <div className="grid grid-cols-2 gap-2">
                <label className="block">
                  <span className="mb-1 block text-[10px] font-medium text-[#e8d49f]/80">
                    Spieler 1
                  </span>
                  <input
                    type="text"
                    maxLength={14}
                    value={playerNames[0]}
                    onChange={(e) => setPlayerNames([e.target.value, playerNames[1]])}
                    className="min-h-[38px] w-full rounded-[2px] border border-[#c9a14a]/50 bg-[#1a110f]/90 px-2.5 py-1.5 text-sm text-[#f5e7c1] focus:border-[#f0d78c] focus:outline-none"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-[10px] font-medium text-[#e8d49f]/80">
                    Spieler 2
                  </span>
                  <input
                    type="text"
                    maxLength={14}
                    value={playerNames[1]}
                    onChange={(e) => setPlayerNames([playerNames[0], e.target.value])}
                    className="min-h-[38px] w-full rounded-[2px] border border-[#c9a14a]/50 bg-[#1a110f]/90 px-2.5 py-1.5 text-sm text-[#f5e7c1] focus:border-[#f0d78c] focus:outline-none"
                  />
                </label>
              </div>

              {/* Collection / Style selector */}
              <div>
                <span className="mb-1 block text-[10px] font-medium text-[#e8d49f]/80">
                  Stilrichtung
                </span>
                <div className="grid grid-cols-3 gap-1 rounded-[2px] border border-[#c9a14a]/35 bg-[#1a110f]/80 p-0.5">
                  <button
                    type="button"
                    onClick={() => setCollectionMode('mixed')}
                    className={`min-h-[36px] cursor-pointer rounded-[2px] px-2 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                      collectionMode === 'mixed'
                        ? 'bg-[#c9a14a] text-[#1c130a]'
                        : 'text-[#e8d49f]/80 hover:text-[#f5e7c1]'
                    }`}
                  >
                    Gemischt
                  </button>
                  <button
                    type="button"
                    onClick={() => setCollectionMode('modern')}
                    className={`min-h-[36px] cursor-pointer rounded-[2px] px-2 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                      collectionMode === 'modern'
                        ? 'bg-[#c9a14a] text-[#1c130a]'
                        : 'text-[#e8d49f]/80 hover:text-[#f5e7c1]'
                    }`}
                  >
                    Moderne
                  </button>
                  <button
                    type="button"
                    onClick={() => setCollectionMode('classics')}
                    className={`min-h-[36px] cursor-pointer rounded-[2px] px-2 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                      collectionMode === 'classics'
                        ? 'bg-[#c9a14a] text-[#1c130a]'
                        : 'text-[#e8d49f]/80 hover:text-[#f5e7c1]'
                    }`}
                  >
                    Klassik
                  </button>
                </div>
              </div>

              {/* Grid fineness & Round count */}
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <span className="mb-1 block text-[10px] font-medium text-[#e8d49f]/80">
                    Ausschnitte
                  </span>
                  <div className="grid grid-cols-3 gap-0.5 rounded-[2px] border border-[#c9a14a]/35 bg-[#1a110f]/80 p-0.5">
                    {GRID_OPTIONS.map((size) => (
                      <button
                        key={size}
                        type="button"
                        onClick={() => setGridSize(size)}
                        className={`min-h-[32px] cursor-pointer rounded-[2px] text-[11px] font-semibold tabular-nums transition-colors ${
                          gridSize === size
                            ? 'bg-[#c9a14a] text-[#1c130a]'
                            : 'text-[#e8d49f]/80 hover:text-[#f5e7c1]'
                        }`}
                      >
                        {size * size}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <span className="mb-1 block text-[10px] font-medium text-[#e8d49f]/80">
                    Runden
                  </span>
                  <div className="grid grid-cols-4 gap-0.5 rounded-[2px] border border-[#c9a14a]/35 bg-[#1a110f]/80 p-0.5">
                    {ROUND_OPTIONS.map((cnt) => (
                      <button
                        key={cnt}
                        type="button"
                        onClick={() => setRoundTarget(cnt)}
                        className={`min-h-[32px] cursor-pointer rounded-[2px] text-[11px] font-semibold tabular-nums transition-colors ${
                          roundTarget === cnt
                            ? 'bg-[#c9a14a] text-[#1c130a]'
                            : 'text-[#e8d49f]/80 hover:text-[#f5e7c1]'
                        }`}
                      >
                        {cnt}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* 1.5-second field zoom toggle */}
              <div className="flex items-center justify-between gap-2 pt-0.5">
                <span className="text-[11px] text-[#e8d49f]/85">Feld-Zoom (1,5 Sek.)</span>
                <div className="flex items-center gap-0.5 rounded-[2px] border border-[#c9a14a]/35 bg-[#1a110f]/80 p-0.5">
                  <button
                    type="button"
                    onClick={() => setAutoZoom(true)}
                    className={`min-h-[28px] cursor-pointer rounded-[2px] px-3 text-[11px] font-semibold transition-colors ${
                      autoZoom ? 'bg-[#c9a14a] text-[#1c130a]' : 'text-[#e8d49f]/75'
                    }`}
                  >
                    An
                  </button>
                  <button
                    type="button"
                    onClick={() => setAutoZoom(false)}
                    className={`min-h-[28px] cursor-pointer rounded-[2px] px-3 text-[11px] font-semibold transition-colors ${
                      !autoZoom ? 'bg-[#c9a14a] text-[#1c130a]' : 'text-[#e8d49f]/75'
                    }`}
                  >
                    Aus
                  </button>
                </div>
              </div>

              <button
                type="button"
                onClick={() => void startGame()}
                className="btn-gold font-display min-h-[48px] w-full cursor-pointer rounded-[2px] px-4 py-2.5 text-sm font-bold tracking-[0.1em] whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f0d78c]"
              >
                Im Vollbild starten
              </button>

              {seenCount > 0 && (
                <p className="text-center text-[11px] text-[#e8d49f]/70 tabular-nums">
                  Bereits gespielt: {seenCount} Werke ·{' '}
                  <button
                    type="button"
                    onClick={() => {
                      clearSeenPaintings();
                      sessionIdsRef.current = new Set();
                      setSeenCount(0);
                    }}
                    className="cursor-pointer underline decoration-[#c9a14a]/50 underline-offset-2 transition-colors hover:text-[#f4dfaa]"
                  >
                    Zurücksetzen
                  </button>
                </p>
              )}
            </div>
          </section>
        )}

        {/* ================= LOADING ================= */}
        {phase === 'LOADING' && (
          <section className="relative z-10 flex h-full flex-col items-center justify-center px-6 text-center">
            <Loader2 className="h-9 w-9 animate-spin text-[#f0d78c]" strokeWidth={1.6} />
            <h2 className="font-display mt-4 text-lg font-semibold text-[#f4dfaa]">
              Sammlung wird geöffnet
            </h2>
            <p className="mt-1.5 max-w-[300px] text-xs leading-relaxed text-[#e6d9be]/80">
              {statusNote || 'Lade gemeinfreie Gemälde …'}
            </p>
          </section>
        )}

        {/* ================= 16:9 TV REVEAL (FULLSCREEN, ZERO-SCROLL) ================= */}
        {isTv && phase === 'REVEAL' && currentOutcome && (
          <section className="relative z-10 flex h-full min-h-0 w-full flex-col overflow-hidden px-6 pt-3.5 pb-[calc(76px_+_env(safe-area-inset-bottom))]">
            {/* Compact top score & round line */}
            <header className="flex h-10 shrink-0 items-center justify-between gap-4 border-b border-[#c9a14a]/28 pb-2">
              <div className="flex items-center gap-4 text-xs text-[#e8d49f]/90 tabular-nums">
                <span className="font-display font-semibold tracking-wider text-[#f4dfaa]">
                  Gemälde {roundNumber} / {effectiveTotalRounds}
                </span>
                <span aria-hidden="true" className="text-[#c9a14a]/50">
                  ·
                </span>
                <span>
                  <span className="text-[#f0d7c9]">{playerNames[0]}:</span>{' '}
                  <strong className="font-display text-[#f4dfaa]">{formatScore(scores[0])}</strong>
                </span>
                <span aria-hidden="true" className="text-[#c9a14a]/50">
                  ·
                </span>
                <span>
                  <span className="text-[#cfe6d6]">{playerNames[1]}:</span>{' '}
                  <strong className="font-display text-[#f4dfaa]">{formatScore(scores[1])}</strong>
                </span>
              </div>
              <CornerUtilityIcons />
            </header>

            {/* Full-screen 2-column exhibition view: left painting + permanent button, right info plaque */}
            <div className="mt-3.5 grid min-h-0 flex-1 grid-cols-[minmax(0,1.25fr)_minmax(340px,0.85fr)] items-stretch gap-6">
              {/* Left column: maximized gold-framed painting + permanently visible Next button directly beneath */}
              <div className="flex min-h-0 min-w-0 flex-col items-center justify-center gap-3">
                <div className="flex min-h-0 w-full flex-1 items-center justify-center">
                  <div
                    className="flex max-h-full max-w-full items-center justify-center"
                    style={{
                      aspectRatio: `${currentAspect}`,
                      height: isLandscape ? 'auto' : '100%',
                      width: isLandscape ? '100%' : 'auto',
                      maxHeight: '100%',
                      maxWidth: '100%',
                    }}
                  >
                    <GoldFrame
                      onClick={() => setZoomed(true)}
                      ariaLabel="Gemälde vergrößert ansehen"
                      className="h-full w-full"
                    >
                      <RevealCanvas
                        painting={currentPainting}
                        gridSize={gridSize}
                        revealedTiles={revealedTiles}
                        fullyRevealed={true}
                        onAspectRatio={setCurrentAspect}
                      />
                    </GoldFrame>
                  </div>
                </div>

                {/* Permanently visible button directly beneath the painting (never requires scrolling) */}
                <button
                  type="button"
                  onClick={handleNextRound}
                  className="btn-gold font-display min-h-[52px] w-full max-w-[420px] shrink-0 cursor-pointer rounded-[2px] px-6 py-2.5 text-sm font-bold tracking-[0.08em] whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f0d78c]"
                >
                  {roundNumber >= roundTarget ? 'Endstand anzeigen' : 'Nächstes Gemälde'}
                </button>
              </div>

              {/* Right column: full curatorial info plaque */}
              <div className="flex min-h-0 flex-col justify-center">
                <InfoPlaque outcome={currentOutcome} isTv />
              </div>
            </div>
          </section>
        )}

        {/* ================= 16:9 TV WIDESCREEN LAYOUT (PLAYING / INPUT) ================= */}
        {isTv && (phase === 'PLAYING' || phase === 'INPUT') && (
          <section className="relative z-10 flex h-full min-h-0 w-full flex-row items-stretch gap-5 px-6 pt-4 pb-[calc(76px_+_env(safe-area-inset-bottom))]">
            {/* Left wing: Fixed header + Player 1 card + (+4 Felder) directly beneath */}
            <aside className="flex w-[23%] min-w-[190px] max-w-[265px] shrink-0 flex-col py-1">
              <div className="flex h-11 shrink-0 flex-col justify-center">
                <p className="font-display text-sm font-semibold leading-tight tracking-wider text-[#f4dfaa] tabular-nums">
                  Gemälde {roundNumber} / {effectiveTotalRounds}
                </p>
                <p className="mt-0.5 text-[11px] text-[#e8d49f]/75 tabular-nums">
                  {revealedCount} / {totalTiles} Felder sichtbar
                </p>
              </div>

              <div className="mt-4 flex h-[204px] shrink-0 flex-col justify-between rounded-[3px] border border-[#c9a14a]/45 bg-[#1a110f]/78 p-4 text-center">
                <p className="truncate font-display text-sm font-semibold text-[#f0d7c9]">
                  {playerNames[0]}
                </p>
                <p className="font-display text-5xl font-bold text-[#f4dfaa] tabular-nums">
                  {formatScore(scores[0])}
                </p>
                <button
                  type="button"
                  disabled={phase !== 'PLAYING'}
                  onClick={() => handlePlayerBuzz(0)}
                  className="btn-player flex min-h-[50px] w-full cursor-pointer items-center justify-center gap-2 rounded-[2px] px-3 py-2 font-display text-xs font-semibold tracking-wider text-[#f4dfaa] disabled:cursor-default disabled:opacity-45"
                >
                  <Hand className="h-4 w-4 shrink-0 text-[#d8b25a]" />
                  <span>Lösen (1)</span>
                </button>
              </div>

              {/* +4 Felder positioned on the left underneath Player 1 */}
              {!allTilesOpen && (
                <div className="mt-3">
                  <button
                    type="button"
                    disabled={phase !== 'PLAYING'}
                    onClick={() => handleRevealStep(4)}
                    className="btn-player font-display flex min-h-[52px] w-full cursor-pointer items-center justify-center gap-2 rounded-[2px] px-3 py-2 text-xs font-semibold tracking-wider text-[#f4dfaa] tabular-nums whitespace-nowrap disabled:opacity-45"
                  >
                    <Layers className="h-4 w-4 text-[#d8b25a]" />
                    <span>+4 Felder</span>
                  </button>
                </div>
              )}

              <div className="mt-3 text-center text-[11px] leading-relaxed text-[#e8d49f]/68 tabular-nums">
                Maler +{POINTS_ARTIST} · Titel +{POINTS_TITLE} · Beschr. +{POINTS_DESCRIPTION} · Fehler {POINTS_WRONG}
              </div>
            </aside>

            {/* Center stage: Massive gold-framed painting */}
            <div className="flex min-h-0 min-w-0 flex-1 flex-col items-center justify-center">
              <div style={playFrameStyle} className="flex items-center justify-center">
                <GoldFrame className="h-full w-full">
                  <RevealCanvas
                    painting={currentPainting}
                    gridSize={gridSize}
                    revealedTiles={revealedTiles}
                    fullyRevealed={isFullyRevealed}
                    onAspectRatio={setCurrentAspect}
                    onImageError={handleImageBroken}
                  />
                </GoldFrame>
              </div>
            </div>

            {/* Right wing: Fixed header + Player 2 card aligned identically to Player 1 + 1 Feld aufdecken beneath */}
            <aside className="flex w-[23%] min-w-[190px] max-w-[265px] shrink-0 flex-col py-1">
              <div className="flex h-11 shrink-0 items-center justify-end">
                <CornerUtilityIcons />
              </div>

              <div className="mt-4 flex h-[204px] shrink-0 flex-col justify-between rounded-[3px] border border-[#c9a14a]/45 bg-[#1a110f]/78 p-4 text-center">
                <p className="truncate font-display text-sm font-semibold text-[#cfe6d6]">
                  {playerNames[1]}
                </p>
                <p className="font-display text-5xl font-bold text-[#f4dfaa] tabular-nums">
                  {formatScore(scores[1])}
                </p>
                <button
                  type="button"
                  disabled={phase !== 'PLAYING'}
                  onClick={() => handlePlayerBuzz(1)}
                  className="btn-player-emerald flex min-h-[50px] w-full cursor-pointer items-center justify-center gap-2 rounded-[2px] px-3 py-2 font-display text-xs font-semibold tracking-wider text-[#f4dfaa] disabled:cursor-default disabled:opacity-45"
                >
                  <Hand className="h-4 w-4 shrink-0 text-[#d8b25a]" />
                  <span>Lösen (2)</span>
                </button>
              </div>

              {/* Single-tile reveal (or show solution) directly beneath Player 2 */}
              <div className="mt-3">
                <button
                  type="button"
                  disabled={phase !== 'PLAYING'}
                  onClick={() => handleRevealStep(1)}
                  className="btn-gold font-display flex min-h-[52px] w-full cursor-pointer items-center justify-center gap-2 rounded-[2px] px-3 py-2 text-xs font-bold tracking-wider whitespace-nowrap disabled:opacity-45"
                >
                  <Eye className="h-4 w-4 shrink-0" />
                  <span>{allTilesOpen ? 'Auflösung zeigen' : '1 Feld aufdecken'}</span>
                </button>
              </div>
            </aside>
          </section>
        )}

        {/* Bottom padding (76px + safe-area) on the game screens keeps the
            controls clear of the Netlify badge in the bottom-right corner. */}
        {/* ================= 9:16 PORTRAIT LAYOUT ================= */}
        {!isTv && (phase === 'PLAYING' || phase === 'INPUT' || phase === 'REVEAL') && (
          <section className="relative z-10 flex h-full min-h-0 flex-col px-4 pt-3 pb-[calc(76px_+_env(safe-area-inset-bottom))]">
            <header className="flex shrink-0 items-center justify-between gap-2">
              <span className="font-display text-xs font-semibold tracking-wide text-[#f4dfaa] tabular-nums">
                Gemälde {roundNumber} / {effectiveTotalRounds}
              </span>
              <CornerUtilityIcons />
            </header>

            <div className="mt-2 grid shrink-0 grid-cols-2 divide-x divide-[#c9a14a]/35 border-y border-[#c9a14a]/35 bg-[#1a110f]/55 py-1.5">
              <div className="flex items-center justify-between gap-2 px-3">
                <span className="truncate text-xs font-medium text-[#f0d7c9]">{playerNames[0]}</span>
                <span className="font-display text-base font-bold text-[#f4dfaa] tabular-nums">
                  {formatScore(scores[0])}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 px-3">
                <span className="truncate text-xs font-medium text-[#cfe6d6]">{playerNames[1]}</span>
                <span className="font-display text-base font-bold text-[#f4dfaa] tabular-nums">
                  {formatScore(scores[1])}
                </span>
              </div>
            </div>

            {phase === 'REVEAL' && currentOutcome ? (
              <div className="mt-2.5 flex min-h-0 flex-1 flex-col gap-2">
                <div className="flex shrink-0 items-center justify-center">
                  <div style={revealFrameStyle} className="flex items-center justify-center">
                    <GoldFrame
                      compact
                      onClick={() => setZoomed(true)}
                      ariaLabel="Gemälde vergrößert ansehen"
                      className="h-full w-full"
                    >
                      <RevealCanvas
                        painting={currentPainting}
                        gridSize={gridSize}
                        revealedTiles={revealedTiles}
                        fullyRevealed={true}
                        onAspectRatio={setCurrentAspect}
                      />
                    </GoldFrame>
                  </div>
                </div>

                {/* Next Painting button directly beneath the solved painting */}
                <button
                  type="button"
                  onClick={handleNextRound}
                  className="btn-gold font-display min-h-[44px] w-full shrink-0 cursor-pointer rounded-[2px] px-4 py-2 text-xs font-bold tracking-wider whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f0d78c]"
                >
                  {roundNumber >= roundTarget ? 'Endstand anzeigen' : 'Nächstes Gemälde'}
                </button>

                <InfoPlaque outcome={currentOutcome} />
              </div>
            ) : (
              <>
                <div className="flex min-h-0 flex-1 flex-col items-center justify-center py-2">
                  <div className="flex min-h-0 w-full flex-1 items-center justify-center">
                    <div style={playFrameStyle} className="flex items-center justify-center">
                      <GoldFrame className="h-full w-full">
                        <RevealCanvas
                          painting={currentPainting}
                          gridSize={gridSize}
                          revealedTiles={revealedTiles}
                          fullyRevealed={isFullyRevealed}
                          onAspectRatio={setCurrentAspect}
                          onImageError={handleImageBroken}
                        />
                      </GoldFrame>
                    </div>
                  </div>

                  <p className="mt-2 shrink-0 text-[11px] tracking-wide text-[#e8d49f]/80 tabular-nums">
                    {revealedCount === 0
                      ? `0 von ${totalTiles} Feldern · Maler +${POINTS_ARTIST} · Titel +${POINTS_TITLE} · Beschr. +${POINTS_DESCRIPTION}`
                      : `${revealedCount} von ${totalTiles} Feldern sichtbar`}
                  </p>
                </div>

                {/* Player buttons aligned equally above; +4 left under Spieler 1, 1 Feld right under Spieler 2 */}
                <div className="shrink-0 space-y-2 pt-1">
                  <div className="grid grid-cols-2 items-start gap-2">
                    <button
                      type="button"
                      onClick={() => handlePlayerBuzz(0)}
                      className="btn-player flex h-[56px] w-full cursor-pointer flex-col items-center justify-center rounded-[2px] px-3 py-1.5 text-center"
                    >
                      <span className="flex max-w-full items-center gap-1.5 font-display text-xs font-semibold tracking-wide text-[#f4dfaa]">
                        <Hand className="h-3.5 w-3.5 shrink-0 text-[#d8b25a]" />
                        <span className="truncate">{playerNames[0]}</span>
                      </span>
                      <span className="mt-0.5 text-[10px] text-[#e6d0c9]/80">Lösung eingeben</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handlePlayerBuzz(1)}
                      className="btn-player-emerald flex h-[56px] w-full cursor-pointer flex-col items-center justify-center rounded-[2px] px-3 py-1.5 text-center"
                    >
                      <span className="flex max-w-full items-center gap-1.5 font-display text-xs font-semibold tracking-wide text-[#f4dfaa]">
                        <Hand className="h-3.5 w-3.5 shrink-0 text-[#d8b25a]" />
                        <span className="truncate">{playerNames[1]}</span>
                      </span>
                      <span className="mt-0.5 text-[10px] text-[#c7e0d0]/80">Lösung eingeben</span>
                    </button>
                  </div>

                  {allTilesOpen ? (
                    <button
                      type="button"
                      onClick={() => handleRevealStep(1)}
                      className="btn-gold font-display flex min-h-[48px] w-full cursor-pointer items-center justify-center gap-2 rounded-[2px] px-4 py-2 text-sm font-bold tracking-wider whitespace-nowrap"
                    >
                      <Eye className="h-4 w-4 shrink-0" />
                      <span>Auflösung zeigen</span>
                    </button>
                  ) : (
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => handleRevealStep(4)}
                        aria-label="Vier Felder aufdecken"
                        className="btn-player font-display flex min-h-[48px] w-full cursor-pointer items-center justify-center gap-1.5 rounded-[2px] px-2 text-xs font-bold tracking-wide text-[#f4dfaa] tabular-nums whitespace-nowrap"
                      >
                        <Layers className="h-3.5 w-3.5 text-[#d8b25a]" />
                        <span>+4 Felder</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRevealStep(1)}
                        className="btn-gold font-display flex min-h-[48px] w-full cursor-pointer items-center justify-center gap-1.5 rounded-[2px] px-2 text-xs font-bold tracking-wide whitespace-nowrap"
                      >
                        <Eye className="h-3.5 w-3.5 shrink-0" />
                        <span>1 Feld aufdecken</span>
                      </button>
                    </div>
                  )}
                </div>
              </>
            )}
          </section>
        )}

        {/* ================= 3-SECOND FULLSCREEN TILE ZOOM ================= */}
        {phase === 'PLAYING' && zoomedTileIndex !== null && (
          <TileZoomOverlay
            painting={currentPainting}
            gridSize={gridSize}
            tileIndex={zoomedTileIndex}
            aspectRatio={currentAspect}
            durationMs={1500}
            playerNames={playerNames}
            isTvMode={isTv}
            onFinish={() => setZoomedTileIndex(null)}
            onBuzz={handlePlayerBuzz}
          />
        )}

        {/* ================= ANSWER INPUT MODAL ================= */}
        {phase === 'INPUT' && activePlayer !== null && (
          <GuessModal
            playerIndex={activePlayer}
            playerName={playerNames[activePlayer]}
            revealedCount={revealedCount}
            totalTiles={totalTiles}
            submitting={guessSubmitting}
            submitError={guessSubmitError}
            onSubmit={handleGuessSubmit}
            onCancel={handleCancelInput}
          />
        )}

        {/* ================= FULL-PAINTING INSPECTION OVERLAY ================= */}
        {zoomed && phase === 'REVEAL' && (
          <div
            className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#120b09]/95 p-5 backdrop-blur-[2px]"
            onClick={() => setZoomed(false)}
            role="dialog"
            aria-modal="true"
            aria-label="Vergrößerte Ansicht des Gemäldes"
          >
            <button
              type="button"
              onClick={() => setZoomed(false)}
              aria-label="Schließen"
              className="absolute top-4 right-4 flex h-10 w-10 cursor-pointer items-center justify-center rounded-full border border-[#c9a14a]/50 bg-[#1a110f] text-[#f4dfaa]"
            >
              <X className="h-5 w-5" />
            </button>
            <div
              style={{
                aspectRatio: `${currentAspect}`,
                maxHeight: '78dvh',
                maxWidth: '90vw',
                height: isTv ? '78dvh' : undefined,
                width: isTv ? undefined : '100%',
              }}
              onClick={(e) => e.stopPropagation()}
            >
              <GoldFrame className="h-full w-full">
                <div className="relative h-full w-full overflow-hidden bg-[#1a120f]">
                  <img
                    src={currentPainting.imageUrl}
                    alt={`${currentPainting.title} von ${currentPainting.artist}`}
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover"
                  />
                </div>
              </GoldFrame>
            </div>
            <p className="font-display mt-3 text-center text-sm font-semibold text-[#f4dfaa]">
              {currentPainting.title}
            </p>
            <p className="font-serif-title text-center text-sm italic text-[#e6d9be]/85">
              {currentPainting.artist} · {currentPainting.year}
            </p>
          </div>
        )}

        {/* ================= FINISHED / FINAL SCOREBOARD ================= */}
        {phase === 'FINISHED' && (
          <section
            className={`relative z-10 flex h-full min-h-0 flex-col ${
              isTv
                ? 'mx-auto w-full max-w-[920px] px-10 pt-6 pb-[calc(76px_+_env(safe-area-inset-bottom))]'
                : 'px-5 pt-6 pb-[calc(76px_+_env(safe-area-inset-bottom))]'
            }`}
          >
            <CornerUtilityIcons className="absolute top-4 right-4" />

            <div className="text-center">
              <div className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-full border border-[#c9a14a]/60 bg-[#c9a14a]/15 text-[#f0d78c]">
                <Trophy className="h-6 w-6" strokeWidth={1.6} />
              </div>
              <p className="text-[11px] tracking-[0.16em] text-[#e8d49f]/80">Endstand</p>
              <h1 className="font-display mt-1 text-2xl font-bold tracking-wide text-[#f4dfaa]">
                {winnerIndex === 'tie' ? 'Unentschieden' : `${playerNames[winnerIndex]} gewinnt`}
              </h1>
              <div className="gold-divider mx-auto mt-3 w-36" />
            </div>

            <div className="mt-4 grid grid-cols-2 gap-3">
              {([0, 1] as const).map((idx) => {
                const isWinner = winnerIndex === idx;
                const s = statsFor(idx);
                return (
                  <div
                    key={idx}
                    className={`rounded-[3px] border px-3 py-3 text-center ${
                      isWinner
                        ? 'parchment-panel border-[#c9a14a] text-[#1e1612]'
                        : 'border-[#c9a14a]/35 bg-[#1a110f]/75 text-[#f3ead6]'
                    }`}
                  >
                    <p
                      className={`truncate text-xs font-semibold ${
                        isWinner ? 'text-[#6b4b12]' : 'text-[#e8d49f]'
                      }`}
                    >
                      {playerNames[idx]}
                    </p>
                    <p className="font-display mt-1 text-3xl font-bold tabular-nums">
                      {formatScore(scores[idx])}
                    </p>
                    <p
                      className={`mt-1 text-[10px] leading-snug tabular-nums ${
                        isWinner ? 'text-[#524338]' : 'text-[#cfc0a7]/80'
                      }`}
                    >
                      {s.artistHits} Maler · {s.titleHits} Titel · {s.descHits} Beschr. · {s.errors} Fehler
                    </p>
                  </div>
                );
              })}
            </div>

            <div className="antique-scroll mt-4 min-h-0 flex-1 overflow-y-auto border-y border-[#c9a14a]/30 py-2">
              <ul className={isTv ? 'grid grid-cols-2 gap-x-6' : 'divide-y divide-[#c9a14a]/18'}>
                {history.map((entry) => (
                  <li
                    key={entry.painting.id}
                    className="flex items-center gap-3 border-b border-[#c9a14a]/18 py-2"
                  >
                    <div className="h-11 w-10 shrink-0 overflow-hidden border border-[#c9a14a]/60 bg-[#1a120f]">
                      <img
                        src={entry.painting.imageUrl}
                        alt={entry.painting.title}
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover"
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-serif-title text-sm font-semibold text-[#f4dfaa]">
                        {entry.painting.title}
                      </p>
                      <p className="truncate text-[11px] text-[#e6d9be]/75">
                        {entry.painting.artist} · {entry.painting.year}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      {entry.playerName ? (
                        <>
                          <span
                            className={`block text-xs font-bold tabular-nums ${
                              entry.delta > 0
                                ? 'text-[#92d6a8]'
                                : entry.delta < 0
                                  ? 'text-[#eb9b97]'
                                  : 'text-[#e8d49f]'
                            }`}
                          >
                            {formatScore(entry.delta)}
                          </span>
                          <span className="block max-w-[74px] truncate text-[10px] text-[#e6d9be]/70">
                            {entry.playerName}
                          </span>
                        </>
                      ) : (
                        <span className="text-xs text-[#e6d9be]/55">—</span>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </div>

            <div className={`mt-4 ${isTv ? 'flex gap-3' : 'space-y-2'}`}>
              <button
                type="button"
                onClick={() => void startGame()}
                className="btn-gold font-display flex min-h-[48px] flex-1 cursor-pointer items-center justify-center gap-2 rounded-[2px] px-4 py-2.5 text-sm font-bold tracking-wider whitespace-nowrap"
              >
                <RotateCcw className="h-4 w-4" />
                <span>Noch einmal spielen</span>
              </button>
              <button
                type="button"
                onClick={() => setPhase('TITLE')}
                className={`cursor-pointer rounded-[2px] px-4 py-1.5 text-xs font-medium text-[#e8d49f]/85 transition-colors hover:bg-[#c9a14a]/10 hover:text-[#f4dfaa] ${
                  isTv ? 'min-h-[48px] border border-[#c9a14a]/35 whitespace-nowrap' : 'min-h-[40px] w-full'
                }`}
              >
                Zurück zum Titelbild
              </button>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
