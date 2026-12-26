import { CURATED_PAINTINGS, Painting, StyleGroup } from '../data/paintings';

export type CollectionMode = 'mixed' | 'modern' | 'classics';

const STORAGE_SEEN_KEY = 'meisterwerke_seen_ids_v1';
const resolvedWikiCache = new Map<string, string>();

const MODERN_GROUPS = new Set<StyleGroup>([
  'expressionismus',
  'moderne_abstrakt',
  'surrealismus_pop',
]);

const CLASSIC_GROUPS = new Set<StyleGroup>([
  'renaissance_barock',
  'romantik_klassizismus',
  'impressionismus',
]);

/**
 * Infers a style bucket from epoch/year so classic and modern works alternate cleanly.
 */
export function inferStyleGroup(p: Painting): StyleGroup {
  if (p.styleGroup) return p.styleGroup;
  const text = `${p.epoch} ${p.year} ${p.artist}`.toLowerCase();

  if (
    /surreal|dada|pop art|regionalismus|magisch|dream|traum|metaphys|hopper|magritte|dal[ií]|warhol|wyeth|kahlo/.test(
      text,
    )
  ) {
    return 'surrealismus_pop';
  }
  if (
    /abstrakt|kubis|cubis|bauhaus|supremat|de stijl|fauvis|futuris|konstruktiv|kandinsky|mondrian|malewi|klee|picasso|duchamp|delaunay|matisse|braque/.test(
      text,
    )
  ) {
    return 'moderne_abstrakt';
  }
  if (
    /expression|blauer reiter|brücke|jugendstil|secession|symbolis|art nouveau|klimt|munch|schiele|kirchner|marc|macke|kokoschka|modigliani|chagall|rousseau/.test(
      text,
    )
  ) {
    return 'expressionismus';
  }
  if (
    /impression|pointillis|post-impression|neoimpression|monet|renoir|degas|seurat|manet|van gogh|gogh|c[eé]zanne|gauguin|pissarro|sisley|caillebotte|toulouse/.test(
      text,
    )
  ) {
    return 'impressionismus';
  }
  if (/romantik|klassizis|realis|biedermeier|präraffaelit|friedrich|turner|goya|delacroix|spitzweg|constable|courbet|hayez|david|géricault/.test(text)) {
    return 'romantik_klassizismus';
  }

  // Year-based fallback
  const yr = p.year.match(/\b(1[4-9]\d{2}|20\d{2})\b/);
  if (yr) {
    const n = Number(yr[1]);
    if (n >= 1930) return 'surrealismus_pop';
    if (n >= 1910) return 'moderne_abstrakt';
    if (n >= 1895) return 'expressionismus';
    if (n >= 1860) return 'impressionismus';
    if (n >= 1760) return 'romantik_klassizismus';
  }
  return 'renaissance_barock';
}

export function loadSeenPaintingIds(): Set<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = localStorage.getItem(STORAGE_SEEN_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      return new Set(parsed.filter((x): x is string => typeof x === 'string'));
    }
  } catch {
    // Ignore storage errors
  }
  return new Set();
}

export function markPaintingSeen(id: string): void {
  if (typeof window === 'undefined' || !id) return;
  try {
    const seen = loadSeenPaintingIds();
    seen.add(id);
    // Cap history size at 600 IDs so storage stays tiny
    const arr = Array.from(seen).slice(-600);
    localStorage.setItem(STORAGE_SEEN_KEY, JSON.stringify(arr));
  } catch {
    // Ignore storage errors
  }
}

export function clearSeenPaintings(): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(STORAGE_SEEN_KEY);
  } catch {
    // Ignore storage errors
  }
}

function buildAutoAliases(raw: string): string[] {
  const clean = raw
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const aliases = new Set<string>();
  if (clean) aliases.add(clean);

  const short = clean.split(/[:–—]/)[0]?.trim();
  if (short && short.length >= 4) aliases.add(short);

  const parts = clean.split(' ').filter((p) => p.length > 0);
  if (parts.length >= 2) {
    const last = parts[parts.length - 1];
    if (last.length >= 4) aliases.add(last);
    if (parts.length >= 3) {
      aliases.add(`${parts[parts.length - 2]} ${last}`);
    }
  }
  return Array.from(aliases);
}

function shuffle<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * Batch-resolves high-resolution public-domain painting URLs from Wikipedia's
 * CORS-enabled pageimages API (de.wikipedia.org / en.wikipedia.org).
 */
async function resolveWikipediaImages(paintings: Painting[]): Promise<void> {
  const byLang: Record<'de' | 'en', Painting[]> = { de: [], en: [] };
  for (const p of paintings) {
    if (p.imageUrl) continue;
    if (!p.wikiTitle || !p.wikiLang) continue;
    const cached = resolvedWikiCache.get(`${p.wikiLang}:${p.wikiTitle}`);
    if (cached) {
      p.imageUrl = cached;
      continue;
    }
    byLang[p.wikiLang].push(p);
  }

  const tasks: Promise<void>[] = [];
  for (const lang of ['de', 'en'] as const) {
    const list = byLang[lang];
    for (let i = 0; i < list.length; i += 20) {
      const chunk = list.slice(i, i + 20);
      const titlesParam = chunk.map((p) => p.wikiTitle!).join('|');
      const url = `https://${lang}.wikipedia.org/w/api.php?action=query&format=json&origin=*&redirects=1&prop=pageimages&pithumbsize=960&titles=${encodeURIComponent(
        titlesParam,
      )}`;
      tasks.push(
        (async () => {
          try {
            const ctrl = new AbortController();
            const timer = window.setTimeout(() => ctrl.abort(), 7000);
            const res = await fetch(url, { signal: ctrl.signal });
            window.clearTimeout(timer);
            if (!res.ok) return;
            const json = (await res.json()) as {
              query?: {
                normalized?: Array<{ from: string; to: string }>;
                redirects?: Array<{ from: string; to: string }>;
                pages?: Record<string, { title?: string; thumbnail?: { source?: string } }>;
              };
            };
            const normMap = new Map<string, string>();
            for (const n of json.query?.normalized ?? []) normMap.set(n.from, n.to);
            for (const r of json.query?.redirects ?? []) normMap.set(r.from, r.to);

            const thumbByTitle = new Map<string, string>();
            for (const page of Object.values(json.query?.pages ?? {})) {
              if (page.title && page.thumbnail?.source) {
                thumbByTitle.set(page.title, page.thumbnail.source);
              }
            }

            for (const painting of chunk) {
              let target = painting.wikiTitle!;
              for (let step = 0; step < 3; step++) {
                const next = normMap.get(target) ?? normMap.get(target.replace(/_/g, ' '));
                if (!next) break;
                target = next;
              }
              const found =
                thumbByTitle.get(target) ?? thumbByTitle.get(target.replace(/_/g, ' '));
              if (found) {
                resolvedWikiCache.set(`${lang}:${painting.wikiTitle!}`, found);
                painting.imageUrl = found;
              }
            }
          } catch {
            // Silently ignore network errors; other pools remain available
          }
        })(),
      );
    }
  }

  await Promise.all(tasks);
}

const AIC_MODERN_TERMS = [
  'Kandinsky',
  'Mondrian',
  'Kirchner',
  'Matisse',
  'Klee',
  'Marc',
  'Schiele',
  'Modigliani',
  'Chagall',
  'Rousseau',
  'Gauguin',
  'Cézanne',
  'Toulouse-Lautrec',
  'Abstract',
  'Modernism',
  'Expressionism',
  'Cubism',
  'Futurism',
  'Surrealism',
];

const AIC_CLASSIC_TERMS = [
  'Monet',
  'Renoir',
  'Degas',
  'Rembrandt',
  'Turner',
  'Pissarro',
  'Manet',
  'Rubens',
  'El Greco',
  'Canaletto',
  'Sargent',
  'Homer',
  'Goya',
  'Velázquez',
  'Caravaggio',
  'Delacroix',
  'Caillebotte',
  'Bierstadt',
  'Sisley',
  'Constable',
];

/**
 * Queries the Art Institute of Chicago Open Access API for fresh public-domain
 * paintings across both classical AND modern art movements.
 */
async function fetchAicPaintings(
  mode: CollectionMode,
  seen: Set<string>,
  limit = 20,
): Promise<Painting[]> {
  const termPool =
    mode === 'modern'
      ? AIC_MODERN_TERMS
      : mode === 'classics'
        ? AIC_CLASSIC_TERMS
        : [...AIC_MODERN_TERMS, ...AIC_CLASSIC_TERMS];
  const chosenTerms = shuffle(termPool).slice(0, 3);
  const results: Painting[] = [];
  const batchSeen = new Set<string>();

  await Promise.all(
    chosenTerms.map(async (q) => {
      try {
        const page = 1 + Math.floor(Math.random() * 2);
        const ctrl = new AbortController();
        const timer = window.setTimeout(() => ctrl.abort(), 7000);
        const url = `https://api.artic.edu/api/v1/artworks/search?q=${encodeURIComponent(
          q,
        )}&query[term][is_public_domain]=true&fields=id,title,artist_title,artist_display,date_display,medium_display,style_title,place_of_origin,image_id,thumbnail,artwork_type_title&page=${page}&limit=16`;
        const res = await fetch(url, { signal: ctrl.signal });
        window.clearTimeout(timer);
        if (!res.ok) return;
        const json = (await res.json()) as {
          config?: { iiif_url?: string };
          data?: Array<{
            id: number;
            title?: string;
            artist_title?: string;
            artist_display?: string;
            date_display?: string;
            medium_display?: string;
            style_title?: string;
            place_of_origin?: string;
            image_id?: string;
            thumbnail?: { alt_text?: string };
            artwork_type_title?: string;
          }>;
        };
        const iiif = json.config?.iiif_url || 'https://www.artic.edu/iiif/2';
        for (const item of json.data ?? []) {
          if (!item.image_id || !item.title || !item.artist_title) continue;
          if (item.artwork_type_title && item.artwork_type_title.toLowerCase() !== 'painting') {
            continue;
          }
          const id = `aic-${item.id}`;
          if (seen.has(id) || batchSeen.has(id)) continue;
          batchSeen.add(id);

          const yearsMatch = item.artist_display?.match(/\d{4}\s*[–-]\s*\d{4}/);
          const artistYears = yearsMatch ? yearsMatch[0].replace('-', '–') : '';

          const candidate: Painting = {
            id,
            title: item.title,
            artist: item.artist_title,
            artistYears,
            year: item.date_display || 'unbekannt',
            epoch: item.style_title || item.place_of_origin || 'Offene Sammlung',
            medium: item.medium_display || 'Öl auf Leinwand',
            location: 'Art Institute of Chicago',
            imageUrl: `${iiif}/${item.image_id}/full/843,/0/default.jpg`,
            source: 'aic',
            epochInfo: item.style_title
              ? `Werk aus dem Art Institute of Chicago (${item.style_title}${
                  item.place_of_origin ? `, ${item.place_of_origin}` : ''
                }).`
              : `Frei zugängliches Werk aus dem Art Institute of Chicago.`,
            contentInfo: item.thumbnail?.alt_text
              ? item.thumbnail.alt_text
              : `${item.medium_display || 'Gemälde'} von ${item.artist_title} (${
                  item.date_display || 'undatiert'
                }).`,
            titleAliases: buildAutoAliases(item.title),
            artistAliases: buildAutoAliases(item.artist_title),
          };
          candidate.styleGroup = inferStyleGroup(candidate);
          results.push(candidate);
        }
      } catch {
        // Ignore network errors gracefully
      }
    }),
  );

  return shuffle(results).slice(0, limit);
}

/**
 * Queries the Metropolitan Museum of Art Open Access API for fresh public-domain
 * European (Dept. 11) and Modern (Dept. 21) paintings.
 */
async function fetchMetPaintings(
  mode: CollectionMode,
  seen: Set<string>,
  limit = 12,
): Promise<Painting[]> {
  try {
    const queryList =
      mode === 'modern'
        ? ['Expressionism', 'Abstract', 'Modern', 'Cubism', 'Kandinsky', 'Matisse', 'Portrait']
        : mode === 'classics'
          ? ['Impressionism', 'Rembrandt', 'Monet', 'Vermeer', 'Renoir', 'Degas', 'Rubens', 'Turner']
          : ['Impressionism', 'Landscape', 'Modern', 'Portrait', 'Expressionism', 'Baroque', 'Still Life'];
    const q = queryList[Math.floor(Math.random() * queryList.length)];
    const deptId = mode === 'modern' ? 21 : mode === 'classics' ? 11 : Math.random() < 0.4 ? 21 : 11;

    const ctrl = new AbortController();
    const timer = window.setTimeout(() => ctrl.abort(), 7000);
    const searchUrl = `https://collectionapi.metmuseum.org/public/collection/v1/search?hasImages=true&isPublicDomain=true&departmentId=${deptId}&q=${encodeURIComponent(
      q,
    )}`;
    const res = await fetch(searchUrl, { signal: ctrl.signal });
    window.clearTimeout(timer);
    if (!res.ok) return [];
    const data = (await res.json()) as { objectIDs?: number[] | null };
    const unseenIds = shuffle(data.objectIDs ?? [])
      .filter((id) => !seen.has(`met-${id}`))
      .slice(0, 18);

    const fetched = await Promise.all(
      unseenIds.map(async (id): Promise<Painting | null> => {
        try {
          const c = new AbortController();
          const t = window.setTimeout(() => c.abort(), 6000);
          const r = await fetch(
            `https://collectionapi.metmuseum.org/public/collection/v1/objects/${id}`,
            { signal: c.signal },
          );
          window.clearTimeout(t);
          if (!r.ok) return null;
          const obj = (await r.json()) as {
            objectID: number;
            isPublicDomain?: boolean;
            primaryImageSmall?: string;
            title?: string;
            artistDisplayName?: string;
            artistBeginDate?: string;
            artistEndDate?: string;
            objectDate?: string;
            medium?: string;
            classification?: string;
            culture?: string;
            period?: string;
            department?: string;
          };
          if (!obj.isPublicDomain || !obj.primaryImageSmall || !obj.title || !obj.artistDisplayName) {
            return null;
          }
          if (obj.classification && !obj.classification.toLowerCase().includes('painting')) {
            return null;
          }
          const years =
            obj.artistBeginDate && obj.artistEndDate
              ? `${obj.artistBeginDate}–${obj.artistEndDate}`
              : '';
          const candidate: Painting = {
            id: `met-${obj.objectID}`,
            title: obj.title,
            artist: obj.artistDisplayName,
            artistYears: years,
            year: obj.objectDate || 'unbekannt',
            epoch: obj.period || obj.culture || (deptId === 21 ? 'Moderne Kunst' : 'Europäische Malerei'),
            medium: obj.medium || 'Öl auf Leinwand',
            location: 'Metropolitan Museum of Art, New York',
            imageUrl: obj.primaryImageSmall,
            source: 'met',
            epochInfo: `Frei zugängliches Werk der Abteilung „${
              obj.department || 'Gemälde'
            }“ im Metropolitan Museum of Art.`,
            contentInfo: `${obj.medium || 'Gemälde'} von ${obj.artistDisplayName}${
              obj.objectDate ? ` (${obj.objectDate})` : ''
            }.`,
            titleAliases: buildAutoAliases(obj.title),
            artistAliases: buildAutoAliases(obj.artistDisplayName),
          };
          candidate.styleGroup = inferStyleGroup(candidate);
          return candidate;
        } catch {
          return null;
        }
      }),
    );

    return fetched.filter((x): x is Painting => x !== null).slice(0, limit);
  } catch {
    return [];
  }
}

/**
 * Interleaves artworks so consecutive rounds always switch style/epoch AND avoid
 * repeating the same artist inside a game session.
 */
function buildStyleDiverseOrder(pool: Painting[], maxCount: number): Painting[] {
  const buckets = new Map<StyleGroup, Painting[]>();
  for (const p of shuffle(pool)) {
    const group = inferStyleGroup(p);
    const list = buckets.get(group) ?? [];
    list.push({ ...p, styleGroup: group });
    buckets.set(group, list);
  }

  const groupOrder = shuffle(Array.from(buckets.keys()));
  const result: Painting[] = [];
  const usedIds = new Set<string>();
  const usedArtists = new Set<string>();

  // Pass 1: round-robin across distinct style groups with unique artists
  let progressed = true;
  while (result.length < maxCount && progressed) {
    progressed = false;
    for (const grp of shuffle(groupOrder)) {
      if (result.length >= maxCount) break;
      const list = buckets.get(grp) ?? [];
      const idx = list.findIndex(
        (p) => !usedIds.has(p.id) && !usedArtists.has(p.artist.toLowerCase()),
      );
      if (idx >= 0) {
        const picked = list.splice(idx, 1)[0];
        usedIds.add(picked.id);
        usedArtists.add(picked.artist.toLowerCase());
        result.push(picked);
        progressed = true;
      }
    }
  }

  // Pass 2: if still needing more works, allow same artist across different styles
  if (result.length < maxCount) {
    const leftovers = shuffle(pool).filter((p) => !usedIds.has(p.id));
    for (const p of leftovers) {
      if (result.length >= maxCount) break;
      usedIds.add(p.id);
      result.push({ ...p, styleGroup: inferStyleGroup(p) });
    }
  }

  return result;
}

export function preloadPaintingImage(url: string, timeoutMs = 6500): Promise<boolean> {
  return new Promise((resolve) => {
    if (!url) {
      resolve(false);
      return;
    }
    const img = new Image();
    img.referrerPolicy = 'no-referrer';
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(ok);
    };
    const timer = window.setTimeout(() => finish(false), timeoutMs);
    img.onload = () => finish(img.naturalWidth > 120 && img.naturalHeight > 120);
    img.onerror = () => finish(false);
    img.src = url;
  });
}

/**
 * Builds a completely fresh, style-alternating deck for every new game/restart.
 * - Strictly excludes previously seen painting IDs from localStorage
 * - Mixes curated classics, modern 20th-century art, and live open-museum artworks
 * - Shuffles order & alternates epochs/styles every session
 */
export async function buildGameDeck(
  mode: CollectionMode,
  count: number,
  excludeThisSession: Set<string> = new Set(),
): Promise<Painting[]> {
  const persistedSeen = loadSeenPaintingIds();
  const seen = new Set<string>([...persistedSeen, ...excludeThisSession]);

  // Filter curated catalog by selected collection mode
  const filteredCurated = CURATED_PAINTINGS.filter((p) => {
    const g = inferStyleGroup(p);
    if (mode === 'modern') return MODERN_GROUPS.has(g);
    if (mode === 'classics') return CLASSIC_GROUPS.has(g);
    return true;
  });

  // Always prefer strictly unseen curated works
  let unseenCurated = shuffle(filteredCurated.filter((p) => !seen.has(p.id))).map((p) => ({
    ...p,
  }));

  // Resolve curated batch + ALWAYS fetch fresh live open-museum works for endless variety!
  const curatedTarget = Math.min(unseenCurated.length, Math.max(count + 4, 14));
  const curatedBatch = unseenCurated.slice(0, curatedTarget);

  const [aicWorks, metWorks] = await Promise.all([
    fetchAicPaintings(mode, seen, Math.max(count, 10)),
    fetchMetPaintings(mode, seen, Math.max(Math.ceil(count / 2), 6)),
    resolveWikipediaImages(curatedBatch),
  ]);

  const readyCurated = curatedBatch.filter((p) => p.imageUrl.length > 0);

  // Merge fresh live museum works & fresh curated works
  let combinedPool: Painting[] = [...readyCurated, ...aicWorks, ...metWorks];

  // If the user has played almost EVERY painting across dozens of restarts, recycle oldest history
  // (still keeping the immediately preceding session excluded!)
  if (combinedPool.length < count) {
    const recycled = shuffle(
      filteredCurated.filter((p) => !excludeThisSession.has(p.id)),
    )
      .slice(0, Math.max(count + 6, 16))
      .map((p) => ({ ...p }));
    await resolveWikipediaImages(recycled);
    const readyRecycled = recycled.filter((p) => p.imageUrl.length > 0);
    // Reset persisted history cleanly so future restarts rotate freshly again
    clearSeenPaintings();
    combinedPool = [...combinedPool, ...readyRecycled];
  }

  // Deduplicate by ID
  const uniqueMap = new Map<string, Painting>();
  for (const p of combinedPool) {
    if (!p.imageUrl || uniqueMap.has(p.id)) continue;
    uniqueMap.set(p.id, p);
  }
  const uniqueList = Array.from(uniqueMap.values());

  // Final safety net if completely offline
  if (uniqueList.length === 0) {
    return shuffle(CURATED_PAINTINGS.filter((p) => p.source === 'local')).slice(0, count);
  }

  // Return extra verified candidates so broken external images can be swapped seamlessly
  return buildStyleDiverseOrder(uniqueList, Math.min(uniqueList.length, count + 8));
}

export function getSourceLabel(source: Painting['source']): string {
  switch (source) {
    case 'wikimedia':
      return 'Wikimedia Commons';
    case 'aic':
      return 'Art Institute of Chicago';
    case 'met':
      return 'Metropolitan Museum of Art';
    case 'local':
    default:
      return 'Klassiker-Archiv';
  }
}
