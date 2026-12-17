/**
 * Lotto Refresh — full data update pipeline for one lottery.
 *
 * 1. Force re-fetch of draw data (year-page scrape merged over static history)
 * 2. Clear + re-scrape the jackpot (5-source cascade)
 * 3. Regenerate the static summary/data JSONs (best-effort; skipped on read-only FS like Vercel)
 */

import { getAllMaxDraws, type LottoMaxDraw } from '@/lib/lotto-max-store';
import { getAll649Draws, type Lotto649Draw } from '@/lib/lotto-649-store';
import { fetchFreshJackpot, type LotteryKey } from '@/lib/jackpot-scraper';

export interface RefreshResult {
  success: boolean;
  lottery: LotteryKey;
  totalDraws: number;
  lastDraw: { drawNumber: number; drawDate: string; numbers: number[]; bonus: number } | null;
  dateRange: { start: string; end: string };
  jackpot: {
    amount: number;
    formatted: string;
    nextDrawDate: string;
    source: string;
    fetchedAt: number;
  };
  staticFilesUpdated: boolean;
  error?: string;
}

interface DrawLike {
  drawNumber: number;
  drawDate: string;
  numbers: number[];
  bonus: number;
}

function buildSummary(draws: DrawLike[]) {
  return {
    totalMainDraws: draws.length,
    dateRange: {
      start: draws[draws.length - 1]?.drawDate || '',
      end: draws[0]?.drawDate || '',
    },
    lastDraw: draws[0] || null,
    recentDraws: draws.slice(0, 30),
  };
}

/** Best-effort static JSON regeneration — silently skips on read-only filesystems (Vercel) */
async function regenerateStaticFiles(lottery: LotteryKey, draws: DrawLike[]): Promise<boolean> {
  try {
    const fs = await import('fs/promises');
    const path = await import('path');
    const publicDir = path.join(process.cwd(), 'public');

    const summary = buildSummary(draws);
    const summaryFile = lottery === 'max' ? 'lotto-summary.json' : 'lotto649-summary.json';
    const dataFile = lottery === 'max' ? 'lotto-data.json' : 'lotto649-data.json';

    // summary: full object; data: max → wrapped object with allMainDraws, 649 → raw array
    const dataPayload = lottery === 'max'
      ? { allMainDraws: draws }
      : draws;

    await fs.writeFile(path.join(publicDir, summaryFile), JSON.stringify(summary), 'utf8');
    await fs.writeFile(path.join(publicDir, dataFile), JSON.stringify(dataPayload), 'utf8');
    console.log(`[refresh-${lottery}] Static files regenerated: ${summaryFile}, ${dataFile}`);
    return true;
  } catch (e) {
    // Read-only FS (Vercel) or permission issue — not fatal
    console.log(`[refresh-${lottery}] Static files not updated (read-only FS?): ${String(e).substring(0, 80)}`);
    return false;
  }
}

export async function refreshLotto(lottery: LotteryKey): Promise<RefreshResult> {
  // 1. Force data re-fetch (scrape recent year pages + static history)
  let draws: (LottoMaxDraw | Lotto649Draw)[];
  try {
    draws = lottery === 'max' ? await getAllMaxDraws(true) : await getAll649Draws(true);
  } catch (e) {
    console.error(`[refresh-${lottery}] Data fetch failed:`, String(e).substring(0, 120));
    throw new Error('No se pudo actualizar los datos de sorteos (fuentes no disponibles)');
  }

  if (!draws || draws.length === 0) {
    throw new Error('Los datos recibidos están vacíos');
  }

  // 2. Fresh jackpot scrape (also updates shared cache)
  const jackpot = await fetchFreshJackpot(lottery);

  // 3. Regenerate static JSONs (local dev only — Vercel FS is read-only)
  const staticFilesUpdated = await regenerateStaticFiles(lottery, draws);

  const last = draws[0];
  return {
    success: true,
    lottery,
    totalDraws: draws.length,
    lastDraw: {
      drawNumber: last.drawNumber,
      drawDate: last.drawDate,
      numbers: last.numbers,
      bonus: last.bonus,
    },
    dateRange: {
      start: draws[draws.length - 1]?.drawDate || '',
      end: last.drawDate,
    },
    jackpot: {
      amount: jackpot.amount,
      formatted: jackpot.formatted,
      nextDrawDate: jackpot.nextDrawDate,
      source: jackpot.source,
      fetchedAt: jackpot.fetchedAt,
    },
    staticFilesUpdated,
  };
}
