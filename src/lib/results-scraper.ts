/**
 * Results Scraper — multi-source draw history fetcher
 *
 * Replaces the retired BCLC/playnow.com ZIP downloads with year-based
 * HTML result pages that are publicly accessible:
 *
 *   PRIMARY:   https://ca.lottonumbers.com/lotto-max/numbers/{year}
 *              https://ca.lottonumbers.com/lotto-649/numbers/{year}
 *   FALLBACK:  https://www.lottomaxnumbers.com/numbers/{year}   (Lotto Max only)
 *
 * Each year page returns up to ~100 most-recent draws of that year.
 * Fetching {currentYear, currentYear-1} yields ~200 recent draws which are
 * merged on top of the full static history (public/lotto-data.json) shipped
 * with the app. New draws receive sequential numbers anchored on the newest
 * static draw.
 */

export type LotteryKey = 'max' | '649';

export interface ScrapedDraw {
  drawDate: string; // YYYY-MM-DD
  numbers: number[];
  bonus: number;
}

export interface NumberedDraw {
  drawNumber: number;
  sequenceNumber: number;
  drawDate: string;
  numbers: number[];
  bonus: number;
}

const MONTHS: Record<string, number> = {
  january: 1, february: 2, march: 3, april: 4, may: 5, june: 6,
  july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
};

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';

const PRIMARY_URLS: Record<LotteryKey, string> = {
  max: 'https://ca.lottonumbers.com/lotto-max/numbers',
  '649': 'https://ca.lottonumbers.com/lotto-649/numbers',
};

const FALLBACK_URLS: Partial<Record<LotteryKey, string>> = {
  max: 'https://www.lottomaxnumbers.com/numbers',
};

/** Hardcoded anchors used only when static JSON history is unavailable */
export const FALLBACK_ANCHORS: Record<LotteryKey, { drawNumber: number; drawDate: string }> = {
  max: { drawNumber: 1285, drawDate: '2026-11-06' },
  '649': { drawNumber: 4466, drawDate: '2026-11-07' },
};

/** Normalize "January 2 2026" → "2026-01-02"; returns null when unparsable */
function normalizeDate(raw: string): string | null {
  const m = raw.trim().match(/^([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})$/);
  if (!m) return null;
  const month = MONTHS[m[1].toLowerCase()];
  if (!month) return null;
  const day = parseInt(m[2], 10);
  const year = parseInt(m[3], 10);
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

async function fetchText(url: string, timeoutMs = 9000): Promise<string> {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: 'text/html,*/*' },
    signal: AbortSignal.timeout(timeoutMs),
    cache: 'no-store',
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

/**
 * Parse ca.lottonumbers.com year pages.
 * Row shape:
 *   <td class="noBefore colour date-row"><strong>Friday</strong><br>January 2 2026</td>
 *   <td class="noBefore balls-row"><ul class="balls">
 *       <li class="ball ball">5</li> ... <li class="ball bonus-ball">49</li>
 *   </ul></td>
 */
function parseLottonumbersYear(html: string): ScrapedDraw[] {
  const rowRe = /<td class="noBefore colour date-row"><strong>[A-Za-z]+<\/strong><br>([A-Za-z]+\s+\d{1,2},?\s+\d{4})<\/td>\s*<td class="noBefore balls-row">\s*<ul class="balls">([\s\S]*?)<\/ul>/g;
  const ballRe = /<li class="ball (?:ball|bonus-ball)">(\d{1,2})<\/li>/g;
  const out: ScrapedDraw[] = [];
  let m: RegExpExecArray | null;
  while ((m = rowRe.exec(html)) !== null) {
    const date = normalizeDate(m[1]);
    if (!date) continue;
    const nums: number[] = [];
    let b: RegExpExecArray | null;
    while ((b = ballRe.exec(m[2])) !== null) nums.push(parseInt(b[1], 10));
    // Max rows: 7 main + bonus (8 total); 6/49 rows: 6 main + bonus (7 total)
    if (nums.length !== 8 && nums.length !== 7) continue;
    const bonus = nums.pop() as number;
    out.push({ drawDate: date, numbers: nums, bonus });
  }
  return out;
}

/**
 * Parse lottomaxnumbers.com year pages (Lotto Max fallback).
 * Row shape:
 *   <a href="/numbers/lotto-max-result-12-15-2026" ...>December 15 2026</a>
 *   ... <ul class="balls"> <li class="ball ball">14</li> ... <li class="ball bonus-ball">7</li></ul>
 */
function parseLottomaxnumbersYear(html: string): ScrapedDraw[] {
  const rowRe = /href="\/numbers\/lotto-max-result-(\d{2})-(\d{2})-(\d{4})"[\s\S]{0,600}?<ul class="balls">([\s\S]*?)<\/ul>/g;
  const ballRe = /<li class="ball (?:ball|bonus-ball)">(\d{1,2})<\/li>/g;
  const out: ScrapedDraw[] = [];
  let m: RegExpExecArray | null;
  while ((m = rowRe.exec(html)) !== null) {
    const date = `${m[3]}-${m[1]}-${m[2]}`; // MM-DD-YYYY → YYYY-MM-DD
    const nums: number[] = [];
    let b: RegExpExecArray | null;
    while ((b = ballRe.exec(m[4])) !== null) nums.push(parseInt(b[1], 10));
    if (nums.length !== 8) continue; // 7 main + bonus
    const bonus = nums.pop() as number;
    out.push({ drawDate: date, numbers: nums, bonus });
  }
  return out;
}

/** Scrape one year page from ca.lottonumbers.com */
export async function scrapeLottonumbersYear(lottery: LotteryKey, year: number): Promise<ScrapedDraw[]> {
  const html = await fetchText(`${PRIMARY_URLS[lottery]}/${year}`);
  const draws = parseLottonumbersYear(html);
  if (draws.length === 0) throw new Error(`lottonumbers: 0 draws parsed for ${lottery}/${year}`);
  console.log(`[results-scraper] ca.lottonumbers ${lottery} ${year}: ${draws.length} draws`);
  return draws;
}

/** Scrape one year page from lottomaxnumbers.com (Max fallback) */
export async function scrapeLottomaxnumbersYear(year: number): Promise<ScrapedDraw[]> {
  const html = await fetchText(`${FALLBACK_URLS.max}/${year}`);
  const draws = parseLottomaxnumbersYear(html);
  if (draws.length === 0) throw new Error(`lottomaxnumbers: 0 draws parsed for ${year}`);
  console.log(`[results-scraper] lottomaxnumbers ${year}: ${draws.length} draws`);
  return draws;
}

/**
 * Fetch recent results for a lottery:
 * current year + previous year from the primary source.
 * If the primary fails entirely, try the fallback (Max only).
 * Result: deduped by date, sorted newest first.
 */
export async function fetchRecentResults(lottery: LotteryKey, forceRefresh = false): Promise<ScrapedDraw[]> {
  const years = [new Date().getFullYear(), new Date().getFullYear() - 1];
  const collected: ScrapedDraw[] = [];
  let primaryOk = false;

  for (const year of years) {
    try {
      collected.push(...await scrapeLottonumbersYear(lottery, year));
      primaryOk = true;
    } catch (e) {
      console.warn(`[results-scraper] primary ${lottery}/${year} failed: ${String(e).substring(0, 80)}`);
    }
  }

  if (!primaryOk && FALLBACK_URLS[lottery]) {
    console.warn(`[results-scraper] primary failed for ${lottery}, trying lottomaxnumbers.com`);
    for (const year of years) {
      try {
        collected.push(...await scrapeLottomaxnumbersYear(year));
      } catch (e) {
        console.warn(`[results-scraper] fallback ${lottery}/${year} failed: ${String(e).substring(0, 80)}`);
      }
    }
  }

  // Dedupe by date (keep first occurrence) and sort newest first
  const byDate = new Map<string, ScrapedDraw>();
  for (const d of collected) {
    if (!byDate.has(d.drawDate)) byDate.set(d.drawDate, d);
  }
  const sorted = [...byDate.values()].sort((a, b) => (a.drawDate < b.drawDate ? 1 : a.drawDate > b.drawDate ? -1 : 0));

  console.log(`[results-scraper] ${lottery}: ${sorted.length} unique recent draws ${forceRefresh ? '(forced)' : ''}`);
  return sorted;
}

/**
 * Merge scraped recent draws on top of the full static history.
 *
 * Numbering rules:
 * - Static history keeps its own draw numbers (authoritative).
 * - Scraped dates newer than the newest static draw get sequential numbers
 *   continuing from it (anchored on static[0] or the hardcoded anchor).
 * - When static history is unavailable, scraped draws are numbered relative
 *   to the hardcoded anchor in both directions.
 */
export function mergeScrapedWithBase(
  base: NumberedDraw[] | null,
  scraped: ScrapedDraw[],
  anchor: { drawNumber: number; drawDate: string },
  lottery: LotteryKey = 'max',
): NumberedDraw[] {
  const anchorPoint = anchor || (base && base.length > 0 ? { drawNumber: base[0].drawNumber, drawDate: base[0].drawDate } : FALLBACK_ANCHORS[lottery]);

  // Dedupe scraped, newest first
  const byDate = new Map<string, ScrapedDraw>();
  for (const d of scraped) if (!byDate.has(d.drawDate)) byDate.set(d.drawDate, d);
  const sorted = [...byDate.values()].sort((a, b) => (a.drawDate < b.drawDate ? 1 : a.drawDate > b.drawDate ? -1 : 0));

  const toNumbered = (d: ScrapedDraw, drawNumber: number): NumberedDraw => ({
    drawNumber,
    sequenceNumber: 0,
    drawDate: d.drawDate,
    numbers: d.numbers,
    bonus: d.bonus,
  });

  // Case 1: no base history — number everything relative to the anchor
  if (!base || base.length === 0) {
    const result: NumberedDraw[] = [];
    // dates newer than anchor → anchorN + k
    const newer = sorted.filter(d => d.drawDate > anchorPoint.drawDate).sort((a, b) => (a.drawDate > b.drawDate ? 1 : -1));
    newer.forEach((d, i) => result.push(toNumbered(d, anchorPoint.drawNumber + i + 1)));
    // anchor date itself (if present) → anchorN
    const atAnchor = byDate.get(anchorPoint.drawDate);
    if (atAnchor) result.push(toNumbered(atAnchor, anchorPoint.drawNumber));
    // dates older than anchor → anchorN - k (counting back in descending order)
    const older = sorted.filter(d => d.drawDate < anchorPoint.drawDate);
    older.forEach((d, i) => result.push(toNumbered(d, anchorPoint.drawNumber - i - 1)));
    result.sort((a, b) => (a.drawDate < b.drawDate ? 1 : a.drawDate > b.drawDate ? -1 : 0));
    return result;
  }

  // Case 2: base exists — keep base, append scraped draws newer than base[0]
  const baseDates = new Set(base.map(b => b.drawDate));
  const anchorDate = anchorPoint.drawDate;
  const newer = sorted
    .filter(d => d.drawDate > anchorDate && !baseDates.has(d.drawDate))
    .sort((a, b) => (a.drawDate > b.drawDate ? 1 : -1));

  const appended = newer.map((d, i) => toNumbered(d, anchorPoint.drawNumber + i + 1));
  const merged = [...appended, ...base];
  merged.sort((a, b) => (a.drawDate < b.drawDate ? 1 : a.drawDate > b.drawDate ? -1 : 0));
  return merged;
}
