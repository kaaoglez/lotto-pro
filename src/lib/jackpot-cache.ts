/**
 * Jackpot Cache — shared between Lotto Max and Lotto 6/49 jackpot routes
 * and the refresh endpoints. Module-level singleton per server process.
 */

export interface JackpotData {
  amount: number;
  formatted: string;
  nextDrawDate: string;
  source: string;
  fetchedAt: number;
}

const CACHE_TTL = 30 * 60 * 1000; // 30 minutes

const caches: Record<'max' | '649', JackpotData | null> = {
  max: null,
  '649': null,
};

export function getJackpotCache(lottery: 'max' | '649'): JackpotData | null {
  const c = caches[lottery];
  if (c && Date.now() - c.fetchedAt < CACHE_TTL) return c;
  return null;
}

/** Return cache even if expired (used to show last-known data while refreshing) */
export function getStaleJackpotCache(lottery: 'max' | '649'): JackpotData | null {
  return caches[lottery];
}

export function setJackpotCache(lottery: 'max' | '649', data: JackpotData): void {
  caches[lottery] = data;
}

export function clearJackpotCache(lottery: 'max' | '649'): void {
  caches[lottery] = null;
}
