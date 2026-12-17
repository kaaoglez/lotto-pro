/**
 * Client-side Results Fetcher
 *
 * The old BCLC/playnow.com ZIP downloads no longer work (the endpoint now
 * returns an HTML page). The client now goes through our own backend,
 * which scrapes year-based result pages (ca.lottonumbers.com) and merges
 * them over the shipped static history.
 *
 * Chain:
 *   1. sessionStorage cache (10 min)
 *   2. Server API  /api/lotto/data | /api/lotto649/data  (scrape + merge)
 *   3. Static JSON /lotto-data.json | /lotto649-data.json (shipped history)
 */

export interface ClientDraw {
  drawNumber: number;
  sequenceNumber: number;
  drawDate: string;
  numbers: number[];
  bonus: number;
}

const CACHE_KEY_PREFIX = 'results_draws_';
const CACHE_TTL = 10 * 60 * 1000; // 10 minutes

type LotteryType = 'lotto-max' | 'lotto-649';

/** Get cached draws from sessionStorage */
function getFromCache(type: string): ClientDraw[] | null {
  try {
    const raw = sessionStorage.getItem(`${CACHE_KEY_PREFIX}${type}`);
    if (!raw) return null;
    const { draws, timestamp } = JSON.parse(raw);
    if (Date.now() - timestamp > CACHE_TTL) {
      sessionStorage.removeItem(`${CACHE_KEY_PREFIX}${type}`);
      return null;
    }
    return draws;
  } catch {
    return null;
  }
}

/** Save draws to sessionStorage cache */
function saveToCache(type: string, draws: ClientDraw[]): void {
  try {
    sessionStorage.setItem(`${CACHE_KEY_PREFIX}${type}`, JSON.stringify({
      draws,
      timestamp: Date.now(),
    }));
  } catch {
    // sessionStorage might be full or unavailable
  }
}

function apiBase(type: LotteryType): string {
  return type === 'lotto-max' ? '/api/lotto/data' : '/api/lotto649/data';
}

function staticFile(type: LotteryType): string {
  return type === 'lotto-max' ? 'lotto-data.json' : 'lotto649-data.json';
}

function normalizeDraws(raw: any[]): ClientDraw[] {
  return (raw || [])
    .filter(d => d && Array.isArray(d.numbers) && d.numbers.length > 0)
    .map(d => ({
      drawNumber: d.drawNumber || 0,
      sequenceNumber: d.sequenceNumber ?? 0,
      drawDate: d.drawDate || d.date || '',
      numbers: d.numbers,
      bonus: d.bonus ?? 0,
    }));
}

/**
 * Load draws through the backend chain (server scrape API → static JSON).
 * Same signature as the legacy fetchBCLCClient so callers don't change.
 */
export async function fetchResultsClient(type: LotteryType): Promise<ClientDraw[]> {
  // 1. Session cache
  const cached = getFromCache(type);
  if (cached && cached.length > 0) {
    console.log(`[results-client] Using cached ${type} data:`, cached.length, 'draws');
    return cached;
  }

  // 2. Server API (scrape + merge happens server-side)
  try {
    const res = await fetch(apiBase(type));
    if (res.ok) {
      const data = await res.json();
      const draws = normalizeDraws(data.allMainDraws || data.all649Draws || (Array.isArray(data) ? data : []));
      if (draws.length > 0) {
        console.log(`[results-client] Loaded ${draws.length} draws from ${apiBase(type)}`);
        saveToCache(type, draws);
        return draws;
      }
    }
  } catch (e) {
    console.warn(`[results-client] API failed for ${type}:`, String(e).substring(0, 80));
  }

  // 3. Static JSON fallback
  try {
    const res = await fetch(`/${staticFile(type)}`);
    if (res.ok) {
      const data = await res.json();
      const draws = normalizeDraws(data.allMainDraws || (Array.isArray(data) ? data : []));
      if (draws.length > 0) {
        console.log(`[results-client] Using static JSON fallback: ${draws.length} draws`);
        saveToCache(type, draws);
        return draws;
      }
    }
  } catch (e) {
    console.warn(`[results-client] Static JSON fallback failed: ${String(e).substring(0, 80)}`);
  }

  throw new Error('No data available from any source');
}

/** Backwards-compatible alias */
export const fetchBCLCClient = fetchResultsClient;

/**
 * Load draws with fallback chain (kept for compatibility).
 * 1. Try server-backed fetch
 * 2. Fall back to static JSON via HTTP
 */
export async function getDrawsWithFallback(
  type: LotteryType,
  staticFile: string
): Promise<ClientDraw[]> {
  try {
    return await fetchResultsClient(type);
  } catch (e) {
    console.warn(`[results-client] fetch failed: ${String(e).substring(0, 80)}`);
  }

  try {
    const res = await fetch(`/${staticFile}`);
    if (res.ok) {
      const data = await res.json();
      const draws = normalizeDraws(data.allMainDraws || (Array.isArray(data) ? data : []));
      if (draws.length > 0) return draws;
    }
  } catch (e) {
    console.warn(`[results-client] Static JSON fallback failed: ${String(e).substring(0, 80)}`);
  }

  throw new Error('No data available from any source');
}

/** Clear the session cache for a specific lottery type */
export function clearCache(type?: string): void {
  if (type) {
    sessionStorage.removeItem(`${CACHE_KEY_PREFIX}${type}`);
  } else {
    Object.keys(sessionStorage)
      .filter(k => k.startsWith(CACHE_KEY_PREFIX))
      .forEach(k => sessionStorage.removeItem(k));
  }
}
