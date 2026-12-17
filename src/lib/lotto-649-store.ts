/**
 * Lotto 6/49 Data Store — Vercel-compatible
 *
 * Source chain (BCLC/playnow.com ZIP retired — now returns an HTML page):
 *   1. Scrape recent year pages (ca.lottonumbers.com)
 *      merged on top of the full static history.
 *   2. Static JSON via HTTP (public/lotto649-data.json — ships with the app).
 *   3. In-memory cache (10 min TTL) to avoid re-scraping on every request.
 *
 * NO filesystem access — works on Vercel serverless and localhost.
 */

import { fetchRecentResults, mergeScrapedWithBase, FALLBACK_ANCHORS, type NumberedDraw } from '@/lib/results-scraper';

export interface Lotto649Draw {
  drawNumber: number;
  sequenceNumber: number;
  drawDate: string;
  numbers: number[];
  bonus: number;
}

/** Build base URL for fetching static assets */
function getBaseUrl(): string {
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`;
  return 'http://localhost:3000';
}

/** Load full history from static JSON file via HTTP (works on Vercel) */
async function loadFromHTTP(): Promise<Lotto649Draw[] | null> {
  try {
    const baseUrl = getBaseUrl();
    const res = await fetch(`${baseUrl}/lotto649-data.json`, {
      signal: AbortSignal.timeout(5000),
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const data = await res.json();
    const draws = Array.isArray(data) ? data : (data.allMainDraws || null);
    if (!draws || draws.length === 0) return null;
    return draws;
  } catch (e) {
    console.log('[649-store] HTTP load failed:', String(e).substring(0, 80));
    return null;
  }
}

// --- In-memory cache (per serverless instance) ---
const CACHE_TTL = 10 * 60 * 1000; // 10 minutes
let memCache: { draws: Lotto649Draw[]; ts: number } | null = null;

/** Get all draws: scrape recent → merge over static history → cache. */
export async function getAll649Draws(forceRefresh = false): Promise<Lotto649Draw[]> {
  if (!forceRefresh && memCache && Date.now() - memCache.ts < CACHE_TTL && memCache.draws.length > 0) {
    return memCache.draws;
  }

  // 1. Full static history (authoritative for draw numbers)
  const base = await loadFromHTTP();

  // 2. Scrape recent year pages and merge on top
  try {
    const scraped = await fetchRecentResults('649', forceRefresh);
    if (scraped.length > 0) {
      const anchor = base && base.length > 0
        ? { drawNumber: base[0].drawNumber, drawDate: base[0].drawDate }
        : FALLBACK_ANCHORS['649'];
      const merged = mergeScrapedWithBase(base as NumberedDraw[] | null, scraped, anchor, '649');
      if (merged.length > 0) {
        console.log('[649-store] merged:', merged.length, 'draws (base', base?.length ?? 0, '+ scraped', scraped.length + ')');
        memCache = { draws: merged, ts: Date.now() };
        return merged;
      }
    }
  } catch (e) {
    console.warn('[649-store] scrape failed:', String(e).substring(0, 80));
  }

  // 3. Fallback: static history alone
  if (base && base.length > 0) {
    console.log('[649-store] Using static JSON only:', base.length, 'draws');
    memCache = { draws: base, ts: Date.now() };
    return base;
  }

  console.error('[649-store] All sources failed');
  throw new Error('No data available — result sources unreachable and no history exists');
}
