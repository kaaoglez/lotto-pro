/**
 * Jackpot Scraper — shared core logic for Lotto Max and Lotto 6/49 jackpot fetching.
 *
 * 5-source cascade with staleness guards. Used by:
 *   - /api/lotto/jackpot        (GET, ?force=1 supported)
 *   - /api/lotto649/jackpot     (GET, ?force=1 supported)
 *   - /api/lotto/refresh        (POST/GET — full data + jackpot refresh)
 *   - /api/lotto649/refresh
 */

import { getAllMaxDraws } from '@/lib/lotto-max-store';
import { getAll649Draws } from '@/lib/lotto-649-store';
import { getJackpotCache, setJackpotCache, type JackpotData } from '@/lib/jackpot-cache';

export type LotteryKey = 'max' | '649';

function formatCAD(amount: number): string {
  if (amount >= 1_000_000) {
    const m = amount / 1_000_000;
    return `$${m % 1 === 0 ? m.toFixed(0) : m.toFixed(1)}M`;
  }
  return `$${amount.toLocaleString('en-CA')}`;
}

function cleanHTML(html: string): string {
  return html
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ').trim();
}

const MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];
const DAYS = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];

function fmtDate(d: Date): string {
  return `${DAYS[d.getDay()]}, ${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
}

function calculateNextDrawFromToday(drawDays: number[]): string {
  const today = new Date();
  const next = new Date(today);
  next.setDate(today.getDate() + 1);
  while (!drawDays.includes(next.getDay())) {
    next.setDate(next.getDate() + 1);
  }
  return fmtDate(next);
}

/** Next draw date from last draw date, with staleness guard (never return a past date) */
function calculateNextDrawDate(lastDrawDateStr: string, drawDays: number[]): string {
  try {
    const lastDraw = new Date(lastDrawDateStr + 'T00:00:00');
    if (isNaN(lastDraw.getTime())) {
      return calculateNextDrawFromToday(drawDays);
    }

    let nextDraw: Date;
    const day = lastDraw.getDay();
    if (drawDays.includes(day)) {
      // Last draw date IS a draw day → next draw is the following draw day
      nextDraw = new Date(lastDraw);
      nextDraw.setDate(nextDraw.getDate() + 1);
      while (!drawDays.includes(nextDraw.getDay())) {
        nextDraw.setDate(nextDraw.getDate() + 1);
      }
    } else {
      nextDraw = new Date(lastDraw);
      nextDraw.setDate(nextDraw.getDate() + 1);
      while (!drawDays.includes(nextDraw.getDay())) {
        nextDraw.setDate(nextDraw.getDate() + 1);
      }
    }

    // Staleness guard: if calculated date is already in the past, recalc from today
    const today = new Date(); today.setHours(0, 0, 0, 0);
    if (nextDraw.getTime() < today.getTime()) {
      return calculateNextDrawFromToday(drawDays);
    }

    return fmtDate(nextDraw);
  } catch {
    return calculateNextDrawFromToday(drawDays);
  }
}

/**
 * Get the REAL last draw date from the live data store (BCLC → static JSON fallback).
 * The old static summary JSONs can be stale — the live store is the source of truth.
 */
async function getLastDrawDate(lottery: LotteryKey): Promise<string> {
  try {
    const draws = lottery === 'max' ? await getAllMaxDraws(false) : await getAll649Draws(false);
    if (draws && draws.length > 0) return draws[0].drawDate;
  } catch { /* fall through to static summary */ }

  try {
    const baseUrl = process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : 'http://localhost:3000';
    const file = lottery === 'max' ? 'lotto-summary.json' : 'lotto649-summary.json';
    const res = await fetch(`${baseUrl}/${file}`, { signal: AbortSignal.timeout(3000) });
    if (!res.ok) return '';
    const summary = await res.json();
    return summary.lastDraw?.drawDate || '';
  } catch {
    return '';
  }
}

const UA = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36', 'Accept': 'text/html', 'Accept-Language': 'en-CA' };

/* ============ LOTTO MAX SOURCES ============ */

async function maxFromLottoNumbers(): Promise<{ amount: number; source: string } | null> {
  try {
    console.log('[jackpot] Trying ca.lottonumbers.com...');
    const r = await fetch('https://ca.lottonumbers.com/lotto-max/numbers/latest', {
      headers: UA, signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) return null;
    const text = cleanHTML(await r.text());
    const m = text.match(/(?:the\s+)?jackpot\s+(?:for\s+the\s+next\s+draw\s+)?(?:is\s+)?(?:estimated\s+at\s+)?\$(\d+(?:\.\d+)?)\s*(?:million|M)/i);
    if (m) {
      const amount = Math.round(parseFloat(m[1]) * 1_000_000);
      console.log(`[jackpot] ca.lottonumbers.com: $${amount.toLocaleString()}`);
      return { amount, source: 'ca.lottonumbers.com' };
    }
    console.log('[jackpot] ca.lottonumbers.com: no match found');
  } catch (e) { console.log(`[jackpot] lottonumbers: ${String(e).substring(0, 80)}`); }
  return null;
}

async function maxFromLottoNet(): Promise<{ amount: number; source: string } | null> {
  try {
    console.log('[jackpot] Trying lotto.net...');
    const r = await fetch('https://www.lotto.net/canada-lotto-max/numbers', {
      headers: UA, signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) return null;
    const text = cleanHTML(await r.text());
    const m = text.match(/estimated\s+jackpot\s+\$(\d+(?:\.\d+)?)\s*(?:million|M)/i);
    if (m) {
      const amount = Math.round(parseFloat(m[1]) * 1_000_000);
      console.log(`[jackpot] lotto.net: $${amount.toLocaleString()}`);
      return { amount, source: 'lotto.net' };
    }
  } catch (e) { console.log(`[jackpot] lotto.net: ${String(e).substring(0, 60)}`); }
  return null;
}

async function maxFromSask(): Promise<{ amount: number; source: string } | null> {
  try {
    console.log('[jackpot] Trying SaskLotteries...');
    const r = await fetch('https://www.sasklotteries.ca/games/lotto-max', {
      headers: UA, signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) return null;
    const text = cleanHTML(await r.text());
    const m = text.match(/LOTTO\s+MAX\s+\$(\d+(?:\.\d+)?)\s+Million/i);
    if (m) {
      const amount = Math.round(parseFloat(m[1]) * 1_000_000);
      console.log(`[jackpot] SaskLotteries: $${amount.toLocaleString()}`);
      return { amount, source: 'SaskLotteries' };
    }
  } catch (e) { console.log(`[jackpot] Sask: ${String(e).substring(0, 80)}`); }
  return null;
}

async function maxFromALC(): Promise<{ amount: number; source: string } | null> {
  try {
    console.log('[jackpot] Trying ALC...');
    const r = await fetch('https://www.alc.ca/content/alc/en/our-games/lotto/lotto-max.html', {
      headers: UA, signal: AbortSignal.timeout(6000),
    });
    if (!r.ok) return null;
    const text = cleanHTML(await r.text());
    const m = text.match(/\$(\d{1,3}(?:,\d{3})+)\s*(?:Gold\s+Ball\s+)?Jackpot/i);
    if (m) {
      const amount = parseInt(m[1].replace(/,/g, ''));
      if (amount >= 5_000_000 && amount <= 120_000_000) {
        console.log(`[jackpot] ALC: $${amount.toLocaleString()}`);
        return { amount, source: 'Atlantic Lottery' };
      }
    }
  } catch (e) { console.log(`[jackpot] ALC: ${String(e).substring(0, 60)}`); }
  return null;
}

async function maxFromLottoMaxNumbers(): Promise<{ amount: number; source: string } | null> {
  try {
    const year = new Date().getFullYear(); // dynamic year — never hardcode
    console.log(`[jackpot] Trying lottomaxnumbers.com (${year})...`);
    const r = await fetch(`https://www.lottomaxnumbers.com/numbers/${year}`, {
      headers: UA, signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) return null;
    const text = cleanHTML(await r.text());
    const amounts = [...text.matchAll(/\$(\d{1,3}(?:,\d{3})+)/g)];
    for (const match of amounts) {
      const amount = parseInt(match[1].replace(/,/g, ''));
      if (amount >= 5_000_000 && amount <= 120_000_000) {
        console.log(`[jackpot] lottomaxnumbers.com: $${amount.toLocaleString()}`);
        return { amount, source: 'lottomaxnumbers.com' };
      }
    }
    console.log('[jackpot] lottomaxnumbers.com: no match found');
  } catch (e) { console.log(`[jackpot] lottomaxnumbers: ${String(e).substring(0, 80)}`); }
  return null;
}

/* ============ LOTTO 6/49 SOURCES ============ */

async function s649FromCaLottoNumbers(): Promise<{ amount: number; source: string } | null> {
  try {
    console.log('[jackpot-649] Trying ca.lottonumbers.com...');
    const r = await fetch('https://ca.lottonumbers.com/lotto-649', {
      headers: UA, signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) return null;
    const text = cleanHTML(await r.text());
    const m = text.match(/(?:estimated\s+)?(?:Lotto\s+6\/?49\s+)?(?:Gold\s+Ball\s+)?jackpot.{0,20}?\$(\d+(?:,\d{3})+)/i);
    if (m) {
      const amount = parseInt(m[1].replace(/,/g, ''));
      if (amount >= 1_000_000 && amount <= 100_000_000) {
        console.log(`[jackpot-649] ca.lottonumbers.com: $${amount.toLocaleString()}`);
        return { amount, source: 'ca.lottonumbers.com' };
      }
    }
    console.log('[jackpot-649] ca.lottonumbers.com: no match found');
  } catch (e) { console.log(`[jackpot-649] ca.lottonumbers: ${String(e).substring(0, 80)}`); }
  return null;
}

async function s649FromLottoNet(): Promise<{ amount: number; source: string } | null> {
  try {
    console.log('[jackpot-649] Trying lotto.net...');
    const r = await fetch('https://www.lotto.net/canada-lotto-649/numbers', {
      headers: UA, signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) return null;
    const text = cleanHTML(await r.text());
    const m = text.match(/(?:estimated\s+)?jackpot.{0,20}?\$(\d+(?:\.\d+)?)\s*(?:million|M)/i);
    if (m) {
      const amount = Math.round(parseFloat(m[1]) * 1_000_000);
      if (amount >= 1_000_000 && amount <= 100_000_000) {
        console.log(`[jackpot-649] lotto.net: $${amount.toLocaleString()}`);
        return { amount, source: 'lotto.net' };
      }
    }
    console.log('[jackpot-649] lotto.net: no match found');
  } catch (e) { console.log(`[jackpot-649] lotto.net: ${String(e).substring(0, 60)}`); }
  return null;
}

async function s649FromSask(): Promise<{ amount: number; source: string } | null> {
  try {
    console.log('[jackpot-649] Trying SaskLotteries...');
    const r = await fetch('https://www.sasklotteries.ca/games/lotto-6-49', {
      headers: UA, signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) return null;
    const text = cleanHTML(await r.text());
    const m = text.match(/(?:LOTTO\s+)?6\/?49.{0,30}?\$(\d+(?:\.\d+)?)\s+Million/i);
    if (m) {
      const amount = Math.round(parseFloat(m[1]) * 1_000_000);
      if (amount >= 1_000_000 && amount <= 100_000_000) {
        console.log(`[jackpot-649] SaskLotteries: $${amount.toLocaleString()}`);
        return { amount, source: 'SaskLotteries' };
      }
    }
  } catch (e) { console.log(`[jackpot-649] Sask: ${String(e).substring(0, 80)}`); }
  return null;
}

async function s649FromALC(): Promise<{ amount: number; source: string } | null> {
  try {
    console.log('[jackpot-649] Trying ALC...');
    const r = await fetch('https://www.alc.ca/content/alc/en/our-games/lotto/lotto-649.html', {
      headers: UA, signal: AbortSignal.timeout(6000),
    });
    if (!r.ok) return null;
    const text = cleanHTML(await r.text());
    const m = text.match(/(?:6\/49|649).{0,50}?\$(\d{1,3}(?:,\d{3})+)/i);
    if (m) {
      const amount = parseInt(m[1].replace(/,/g, ''));
      if (amount >= 1_000_000 && amount <= 100_000_000) {
        console.log(`[jackpot-649] ALC: $${amount.toLocaleString()}`);
        return { amount, source: 'Atlantic Lottery' };
      }
    }
  } catch (e) { console.log(`[jackpot-649] ALC: ${String(e).substring(0, 60)}`); }
  return null;
}

async function s649FromLottoNumbers(): Promise<{ amount: number; source: string } | null> {
  try {
    console.log('[jackpot-649] Trying lottonumbers.com...');
    const r = await fetch('https://www.lottonumbers.com/canada/6-49', {
      headers: UA, signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) return null;
    const text = cleanHTML(await r.text());
    const m = text.match(/jackpot.{0,30}?\$(\d+(?:\.\d+)?)\s*(?:million|M)/i);
    if (m) {
      const amount = Math.round(parseFloat(m[1]) * 1_000_000);
      if (amount >= 1_000_000 && amount <= 100_000_000) {
        console.log(`[jackpot-649] lottonumbers.com: $${amount.toLocaleString()}`);
        return { amount, source: 'lottonumbers.com' };
      }
    }
  } catch (e) { console.log(`[jackpot-649] lottonumbers: ${String(e).substring(0, 80)}`); }
  return null;
}

/* ============ PUBLIC API ============ */

/** Scrape a fresh jackpot amount from the 5-source cascade */
async function fetchJackpotAmount(lottery: LotteryKey): Promise<{ amount: number; source: string }> {
  if (lottery === 'max') {
    let r = await maxFromLottoNumbers(); if (r) return r;
    r = await maxFromLottoNet(); if (r) return r;
    r = await maxFromSask(); if (r) return r;
    r = await maxFromALC(); if (r) return r;
    r = await maxFromLottoMaxNumbers(); if (r) return r;
    return { amount: 18_000_000, source: 'default ($18M base)' };
  }
  let r = await s649FromCaLottoNumbers(); if (r) return r;
  r = await s649FromLottoNet(); if (r) return r;
  r = await s649FromSask(); if (r) return r;
  r = await s649FromALC(); if (r) return r;
  r = await s649FromLottoNumbers(); if (r) return r;
  return { amount: 5_000_000, source: 'default ($5M base)' };
}

/** Force-scrape a fresh jackpot, update the shared cache, and return it */
export async function fetchFreshJackpot(lottery: LotteryKey): Promise<JackpotData> {
  const { amount, source } = await fetchJackpotAmount(lottery);
  const drawDays = lottery === 'max' ? [2, 5] : [3, 6]; // Max: Tue/Fri, 6/49: Wed/Sat

  const lastDrawDate = await getLastDrawDate(lottery);
  const nextDrawDate = lastDrawDate
    ? calculateNextDrawDate(lastDrawDate, drawDays)
    : calculateNextDrawFromToday(drawDays);

  const data: JackpotData = {
    amount,
    formatted: formatCAD(amount),
    nextDrawDate,
    source,
    fetchedAt: Date.now(),
  };
  setJackpotCache(lottery, data);
  const tag = lottery === 'max' ? '[jackpot]' : '[jackpot-649]';
  console.log(`${tag} Final: ${data.formatted} from ${source} | Next draw: ${nextDrawDate}`);
  return data;
}

/** Main entry: return cached jackpot if valid, otherwise fetch fresh */
export async function getJackpot(lottery: LotteryKey, force = false): Promise<JackpotData & { cached?: boolean }> {
  if (!force) {
    const cached = getJackpotCache(lottery);
    if (cached) return { ...cached, cached: true };
  }
  return fetchFreshJackpot(lottery);
}
