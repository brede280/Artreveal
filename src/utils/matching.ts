import { Painting } from '../data/paintings';

export const POINTS_ARTIST = 10;
export const POINTS_TITLE = 20;
export const POINTS_DESCRIPTION = 5;
export const POINTS_WRONG = -10;

export interface GroundingSource {
  url: string;
  title?: string;
}

export interface SplitGuessEvaluation {
  artistInput: string;
  titleInput: string;
  descriptionInput?: string;
  artistCorrect: boolean | null; // null = left empty
  titleCorrect: boolean | null;  // null = left empty
  descriptionCorrect?: boolean | null;
  descriptionReason?: string;
  descriptionGuessedWork?: string;
  descriptionSources?: GroundingSource[];
  artistDelta: number;
  titleDelta: number;
  descriptionDelta?: number;
  totalDelta: number;
  summary: string;
  /** True when user only entered one field and it matched the *other* category (helpful fallback). */
  crossMatchedTo?: 'artist' | 'title';
}

const STOP_ARTICLES = /^(der|die|das|ein|eine|the|a|an|la|le|les|de|het)\s+/i;

function normalize(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/ß/g, 'ss')
    .replace(/ä/g, 'a')
    .replace(/ö/g, 'o')
    .replace(/ü/g, 'u')
    .replace(/œ/g, 'oe')
    .replace(/æ/g, 'ae')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[.,!?;:'"„“‚‘()[\]–—-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripArticle(text: string): string {
  return text.replace(STOP_ARTICLES, '').trim();
}

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;

  const dp: number[] = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const temp = dp[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = temp;
    }
  }
  return dp[n];
}

function matchesAlias(rawGuess: string, alias: string): boolean {
  const g = stripArticle(normalize(rawGuess));
  const a = stripArticle(normalize(alias));
  if (!g || !a) return false;
  if (g === a) return true;
  if (g.length < 4) return false;

  const maxDist = a.length >= 12 ? 2 : a.length >= 5 ? 1 : 0;
  if (maxDist > 0 && levenshtein(g, a) <= maxDist) return true;

  return false;
}

function matchesAnyAlias(guess: string, aliases: string[], isArtist: boolean): boolean {
  const cleaned = stripArticle(normalize(guess));
  if (cleaned.length < 3) return false;

  if (aliases.some((alias) => matchesAlias(guess, alias))) return true;

  // Partial word-boundary match for longer inputs (e.g., "Caspar Friedrich" or full surname)
  if (isArtist) {
    return aliases.some((alias) => {
      const a = stripArticle(normalize(alias));
      return a.length >= 4 && new RegExp(`\\b${a}\\b`).test(cleaned);
    });
  }

  return aliases.some((alias) => {
    const a = stripArticle(normalize(alias));
    return a.length >= 5 && cleaned.includes(a);
  });
}

/**
 * Evaluates separate artist (+10) and title (+20) inputs with −10 penalty per wrong entry.
 * If only one field is filled and it unmistakably matches the other field, awards it fairly.
 */
export function evaluateSplitGuess(
  rawArtist: string,
  rawTitle: string,
  painting: Painting,
): SplitGuessEvaluation {
  const artistInput = rawArtist.trim();
  const titleInput = rawTitle.trim();

  const hasArtist = artistInput.length > 0;
  const hasTitle = titleInput.length > 0;

  // Only one field filled: check intended category first, then cross-match gracefully
  if (hasArtist && !hasTitle) {
    if (matchesAnyAlias(artistInput, painting.artistAliases, true)) {
      return {
        artistInput,
        titleInput,
        artistCorrect: true,
        titleCorrect: null,
        artistDelta: POINTS_ARTIST,
        titleDelta: 0,
        totalDelta: POINTS_ARTIST,
        summary: `Maler richtig (+${POINTS_ARTIST})`,
      };
    }
    if (matchesAnyAlias(artistInput, painting.titleAliases, false)) {
      return {
        artistInput,
        titleInput,
        artistCorrect: null,
        titleCorrect: true,
        artistDelta: 0,
        titleDelta: POINTS_TITLE,
        totalDelta: POINTS_TITLE,
        summary: `Titel erkannt (+${POINTS_TITLE})`,
        crossMatchedTo: 'title',
      };
    }
    return {
      artistInput,
      titleInput,
      artistCorrect: false,
      titleCorrect: null,
      artistDelta: POINTS_WRONG,
      titleDelta: 0,
      totalDelta: POINTS_WRONG,
      summary: `Maler falsch (${POINTS_WRONG})`,
    };
  }

  if (!hasArtist && hasTitle) {
    if (matchesAnyAlias(titleInput, painting.titleAliases, false)) {
      return {
        artistInput,
        titleInput,
        artistCorrect: null,
        titleCorrect: true,
        artistDelta: 0,
        titleDelta: POINTS_TITLE,
        totalDelta: POINTS_TITLE,
        summary: `Titel richtig (+${POINTS_TITLE})`,
      };
    }
    if (matchesAnyAlias(titleInput, painting.artistAliases, true)) {
      return {
        artistInput,
        titleInput,
        artistCorrect: true,
        titleCorrect: null,
        artistDelta: POINTS_ARTIST,
        titleDelta: 0,
        totalDelta: POINTS_ARTIST,
        summary: `Maler erkannt (+${POINTS_ARTIST})`,
        crossMatchedTo: 'artist',
      };
    }
    return {
      artistInput,
      titleInput,
      artistCorrect: null,
      titleCorrect: false,
      artistDelta: 0,
      titleDelta: POINTS_WRONG,
      totalDelta: POINTS_WRONG,
      summary: `Titel falsch (${POINTS_WRONG})`,
    };
  }

  // Both fields filled: score independently
  const artistOk = matchesAnyAlias(artistInput, painting.artistAliases, true);
  const titleOk = matchesAnyAlias(titleInput, painting.titleAliases, false);
  const artistDelta = artistOk ? POINTS_ARTIST : POINTS_WRONG;
  const titleDelta = titleOk ? POINTS_TITLE : POINTS_WRONG;
  const totalDelta = artistDelta + titleDelta;

  const parts: string[] = [
    artistOk ? `Maler richtig (+${POINTS_ARTIST})` : `Maler falsch (${POINTS_WRONG})`,
    titleOk ? `Titel richtig (+${POINTS_TITLE})` : `Titel falsch (${POINTS_WRONG})`,
  ];

  return {
    artistInput,
    titleInput,
    artistCorrect: artistOk,
    titleCorrect: titleOk,
    artistDelta,
    titleDelta,
    totalDelta,
    summary: parts.join(' · '),
  };
}
