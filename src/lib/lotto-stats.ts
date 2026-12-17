/**
 * Lotto Stats Engine — deep statistical analysis shared by Lotto Max and Lotto 6/49.
 *
 * Parameterized by (draws, maxNum, numCount). Feeds the /api/{lottery}/stats routes
 * and the "Estadísticas" tab in the UI.
 */

export interface DrawLike {
  drawNumber: number;
  drawDate: string;
  numbers: number[];
  bonus: number;
}

export interface FreqItem {
  n: number;
  count: number;        // total appearances
  pct: number;          // % of draws containing this number
  drawsSince: number;   // draws elapsed since last appearance (0 = in last draw)
  lastSeen: string;     // draw date of last appearance
  lastSeenNum: number;  // draw number of last appearance
  avgInterval: number;  // mean draws between appearances
}

export interface PairItem {
  a: number;
  b: number;
  count: number;
}

export interface ChainStats {
  avgRepeated: number;       // mean numbers shared between consecutive draws
  rate: number;              // % of consecutive-draw pairs that share ≥1 number
  distribution: { k: number; count: number }[]; // histogram of shared-number counts
  maxShared: number;         // record
  maxExample: { drawA: number; dateA: string; drawB: number; dateB: string; numbers: number[] } | null;
}

export interface SumStats {
  min: number; max: number; avg: number;
  p10: number; p25: number; p50: number; p75: number; p90: number;
  histogram: { bucket: string; count: number }[]; // buckets of 10
}

export interface LottoStats {
  totalDraws: number;
  range: { start: string; end: string };
  frequency: FreqItem[];
  hot: FreqItem[];      // top 6 by count (full history)
  cold: FreqItem[];     // bottom 6 by count
  overdue: FreqItem[];  // top 8 by drawsSince
  topPairs: PairItem[]; // top 10 most repeated pairs
  chains: ChainStats;   // repetitions between consecutive draws (encadenamientos)
  sums: SumStats;       // historical sum distribution (validates DNA "ideal range")
  parity: { evens: number; count: number }[]; // distribution of even-number counts
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

export function computeStats(draws: DrawLike[], maxNum: number, numCount: number): LottoStats {
  const total = draws.length;
  // Draws are sorted newest-first; iterate oldest → newest for chronological logic
  const chrono = [...draws].sort((a, b) => a.drawNumber - b.drawNumber);

  /* ── Frequency + overdue ── */
  const counts = new Map<number, number>();
  const lastSeenIdx = new Map<number, number>(); // index in chrono of last appearance
  for (let n = 1; n <= maxNum; n++) { counts.set(n, 0); lastSeenIdx.set(n, -1); }
  chrono.forEach((d, i) => {
    for (const n of d.numbers) {
      counts.set(n, (counts.get(n) || 0) + 1);
      lastSeenIdx.set(n, i);
    }
  });

  const frequency: FreqItem[] = [];
  for (let n = 1; n <= maxNum; n++) {
    const c = counts.get(n) || 0;
    const li = lastSeenIdx.get(n) ?? -1;
    const drawsSince = li === -1 ? total : total - 1 - li;
    frequency.push({
      n,
      count: c,
      pct: total > 0 ? Math.round((c / total) * 1000) / 10 : 0,
      drawsSince,
      lastSeen: li === -1 ? '' : chrono[li].drawDate,
      lastSeenNum: li === -1 ? 0 : chrono[li].drawNumber,
      avgInterval: c > 0 ? Math.round((total / c) * 10) / 10 : 0,
    });
  }

  const hot = [...frequency].sort((a, b) => b.count - a.count).slice(0, 6);
  const cold = [...frequency].sort((a, b) => a.count - b.count).slice(0, 6);
  const overdue = [...frequency].sort((a, b) => b.drawsSince - a.drawsSince).slice(0, 8);

  /* ── Top pairs ── */
  const pairCounts = new Map<string, PairItem>();
  for (const d of draws) {
    const s = [...d.numbers].sort((a, b) => a - b);
    for (let i = 0; i < s.length; i++) {
      for (let j = i + 1; j < s.length; j++) {
        const key = `${s[i]}-${s[j]}`;
        const cur = pairCounts.get(key);
        if (cur) cur.count++;
        else pairCounts.set(key, { a: s[i], b: s[j], count: 1 });
      }
    }
  }
  const topPairs = [...pairCounts.values()].sort((a, b) => b.count - a.count).slice(0, 10);

  /* ── Chains: numbers shared between consecutive draws ── */
  const dist = new Map<number, number>();
  let sharedSum = 0;
  let pairsWithShared = 0;
  let consecutivePairs = 0;
  let maxShared = 0;
  let maxExample: ChainStats['maxExample'] = null;
  for (let i = 1; i < chrono.length; i++) {
    const prev = new Set(chrono[i - 1].numbers);
    const shared = chrono[i].numbers.filter(n => prev.has(n));
    const k = shared.length;
    consecutivePairs++;
    sharedSum += k;
    dist.set(k, (dist.get(k) || 0) + 1);
    if (k > 0) pairsWithShared++;
    if (k > maxShared) {
      maxShared = k;
      maxExample = {
        drawA: chrono[i - 1].drawNumber, dateA: chrono[i - 1].drawDate,
        drawB: chrono[i].drawNumber, dateB: chrono[i].drawDate,
        numbers: shared,
      };
    }
  }
  const distribution: { k: number; count: number }[] = [];
  const maxK = Math.max(...dist.keys(), numCount >= 7 ? 3 : 2);
  for (let k = 0; k <= maxK; k++) distribution.push({ k, count: dist.get(k) || 0 });
  const chains: ChainStats = {
    avgRepeated: consecutivePairs > 0 ? Math.round((sharedSum / consecutivePairs) * 100) / 100 : 0,
    rate: consecutivePairs > 0 ? Math.round((pairsWithShared / consecutivePairs) * 1000) / 10 : 0,
    distribution,
    maxShared,
    maxExample,
  };

  /* ── Sum distribution ── */
  const sums = draws.map(d => d.numbers.reduce((a, b) => a + b, 0)).sort((a, b) => a - b);
  const sumMin = sums[0] ?? 0;
  const sumMax = sums[sums.length - 1] ?? 0;
  const sumAvg = sums.length ? Math.round((sums.reduce((a, b) => a + b, 0) / sums.length) * 10) / 10 : 0;
  const histMap = new Map<number, number>();
  for (const s of sums) {
    const bucket = Math.floor(s / 10) * 10;
    histMap.set(bucket, (histMap.get(bucket) || 0) + 1);
  }
  const histogram = [...histMap.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([b, c]) => ({ bucket: `${b}-${b + 9}`, count: c }));
  const sumStats: SumStats = {
    min: sumMin, max: sumMax, avg: sumAvg,
    p10: percentile(sums, 10), p25: percentile(sums, 25), p50: percentile(sums, 50),
    p75: percentile(sums, 75), p90: percentile(sums, 90),
    histogram,
  };

  /* ── Parity distribution ── */
  const parityMap = new Map<number, number>();
  for (const d of draws) {
    const evens = d.numbers.filter(n => n % 2 === 0).length;
    parityMap.set(evens, (parityMap.get(evens) || 0) + 1);
  }
  const parity: { evens: number; count: number }[] = [];
  for (let e = 0; e <= numCount; e++) parity.push({ evens: e, count: parityMap.get(e) || 0 });

  return {
    totalDraws: total,
    range: {
      start: chrono[0]?.drawDate || '',
      end: chrono[chrono.length - 1]?.drawDate || '',
    },
    frequency,
    hot,
    cold,
    overdue,
    topPairs,
    chains,
    sums: sumStats,
    parity,
  };
}
