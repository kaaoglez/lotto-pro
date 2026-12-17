/**
 * Lotto Lab Engine — 5 levels of deep lottery study, shared by Lotto Max and Lotto 6/49.
 *
 * Level 1 — Fundamentos: condensed recap of classic stats (hot/cold/overdue/pairs/chains/sums/parity)
 * Level 2 — Estructura: co-occurrence mates, triples, consecutive runs, sector coverage, spread
 * Level 3 — Tendencias: overdue index, sum timeline + moving average, weekday & yearly behavior
 * Level 4 — Predicción: composite scoring model (freq/momentum/due/affinity) + balanced lines
 * Level 5 — Backtesting: honest walk-forward evaluation of the model vs random baseline
 *
 * Feeds the /api/{lottery}/lab routes and the "Laboratorio" tab in the UI.
 */

import { computeStats, type DrawLike } from './lotto-stats';

/* ────────────────────────── Types ────────────────────────── */

export interface LabBasics {
  hot: { n: number; count: number; pct: number }[];
  cold: { n: number; count: number; pct: number }[];
  overdue: { n: number; drawsSince: number }[];
  topPairs: { a: number; b: number; count: number }[];
  chains: { avgRepeated: number; rate: number; maxShared: number };
  sums: { avg: number; p25: number; p50: number; p75: number };
  parityTop: { evens: number; pct: number }[];
}

export interface LabStructure {
  mates: Record<number, { n: number; count: number }[]>;
  triples: { a: number; b: number; c: number; count: number }[];
  consecutive: { pctDrawsWith: number; avgPairs: number; dist: { run: number; count: number }[] };
  sectors: { label: string; avgPerDraw: number; expectedAvg: number; pct: number; expectedPct: number }[];
  spread: { avg: number; min: number; max: number };
}

export interface LabTrends {
  gapIndex: { n: number; drawsSince: number; avgInterval: number; ratio: number }[];
  timeline: { drawNumber: number; drawDate: string; sum: number; ma: number }[];
  trend: 'up' | 'down' | 'flat';
  last20Avg: number;
  prev20Avg: number;
  weekday: { day: number; draws: number; avgSum: number; top: { n: number; count: number }[] }[];
  yearly: { year: string; draws: number; avgSum: number; hotN: number; hotCount: number }[];
}

export interface LabPrediction {
  weights: { freq: number; momentum: number; due: number; affinity: number };
  pool: { n: number; score: number; parts: { freq: number; momentum: number; due: number; affinity: number } }[];
  lines: { numbers: number[]; score: number }[];
}

export interface LabBacktest {
  steps: number;
  poolSize: number;
  avgHits: number;
  baseline: number;
  lift: number;
  dist: { hits: number; count: number }[];
  pctAtLeast3: number;
  pctAtLeast4: number;
  best: { drawNumber: number; drawDate: string; hits: number } | null;
  recent: { drawNumber: number; drawDate: string; hits: number; predicted: number[]; actual: number[] }[];
}

export interface LabData {
  totalDraws: number;
  range: { start: string; end: string };
  basics: LabBasics;
  structure: LabStructure;
  trends: LabTrends;
  prediction: LabPrediction;
  backtest: LabBacktest;
}

/* ────────────────────────── Helpers ────────────────────────── */

const W = { freq: 0.30, momentum: 0.25, due: 0.25, affinity: 0.20 };

/** Deterministic RNG (mulberry32) so generated lines are reproducible. */
function mulberry32(seed: number) {
  let s = seed | 0;
  return () => {
    s = (s + 0x6D2B79F5) | 0;
    let x = Math.imul(s ^ (s >>> 15), 1 | s);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

function round2(v: number): number { return Math.round(v * 100) / 100; }

function parseDay(dateStr: string): number {
  try {
    const d = new Date(dateStr + 'T00:00:00');
    if (isNaN(d.getTime())) return -1;
    return d.getDay();
  } catch { return -1; }
}

interface ScoredNum {
  n: number;
  score: number;
  parts: { freq: number; momentum: number; due: number; affinity: number };
}

/**
 * Composite scoring model. Used both by Level 4 (full history) and
 * Level 5 (walk-forward on training prefixes).
 */
function scoreNumbers(chrono: DrawLike[], maxNum: number, numCount: number, pairCounts: Map<string, number> | null): ScoredNum[] {
  const total = chrono.length;
  const recent = Math.min(100, total);
  const short = Math.min(30, recent);
  const prior = Math.max(1, recent - short);
  const expectedRate = numCount / maxNum;

  // Window counts
  const cRecent = new Map<number, number>();
  const cShort = new Map<number, number>();
  const cPrior = new Map<number, number>();
  for (let i = total - recent; i < total; i++) {
    const d = chrono[i];
    for (const n of d.numbers) {
      cRecent.set(n, (cRecent.get(n) || 0) + 1);
      if (i >= total - short) cShort.set(n, (cShort.get(n) || 0) + 1);
      else cPrior.set(n, (cPrior.get(n) || 0) + 1);
    }
  }

  // Full-history counts + last appearance
  const cAll = new Map<number, number>();
  const lastIdx = new Map<number, number>();
  chrono.forEach((d, i) => {
    for (const n of d.numbers) {
      cAll.set(n, (cAll.get(n) || 0) + 1);
      lastIdx.set(n, i);
    }
  });

  // Affinity: historical co-occurrence with the latest draw's numbers ("followers")
  const affinityRaw = new Map<number, number>();
  if (pairCounts && total > 0) {
    const lastSet = new Set(chrono[total - 1].numbers);
    for (const l of chrono[total - 1].numbers) {
      for (let m = 1; m <= maxNum; m++) {
        if (lastSet.has(m) || m === l) continue;
        const key = l < m ? `${l}-${m}` : `${m}-${l}`;
        const c = pairCounts.get(key);
        if (c) affinityRaw.set(m, (affinityRaw.get(m) || 0) + c);
      }
    }
  }
  const maxAff = Math.max(1, ...Array.from(affinityRaw.values()));

  const out: ScoredNum[] = [];
  for (let n = 1; n <= maxNum; n++) {
    // FREQ — recent appearance rate vs theoretical expectation (1.5x expected = perfect 1.0)
    const rate = (cRecent.get(n) || 0) / recent;
    const freq = Math.max(0, Math.min(1, rate / expectedRate / 1.5));

    // MOMENTUM — rate in last 30 vs the 70 before (ratio ~1 stable, >1.2 rising)
    const sRate = (cShort.get(n) || 0) / short;
    const pRate = (cPrior.get(n) || 0) / prior;
    const ratio = pRate > 0 ? sRate / pRate : (sRate > 0 ? 1.5 : 1);
    const momentum = Math.max(0, Math.min(1, (ratio - 0.6) / 1.2));

    // DUE — drawsSince vs personal average interval (2x interval = fully "due")
    const c = cAll.get(n) || 0;
    const avgInt = c > 0 ? total / c : maxNum / numCount;
    const drawsSince = lastIdx.has(n) ? total - 1 - (lastIdx.get(n) as number) : total;
    const due = Math.max(0, Math.min(1, drawsSince / avgInt / 2));

    // AFFINITY — normalized co-occurrence strength with the last draw
    const aff = (affinityRaw.get(n) || 0) / maxAff;

    const score = W.freq * freq + W.momentum * momentum + W.due * due + W.affinity * aff;
    out.push({ n, score, parts: { freq, momentum, due, affinity: aff } });
  }
  return out;
}

/** Build co-occurrence pair counts over a draw range. */
function buildPairMap(draws: DrawLike[]): Map<string, number> {
  const pc = new Map<string, number>();
  for (const d of draws) {
    const s = [...d.numbers].sort((a, b) => a - b);
    for (let i = 0; i < s.length; i++) {
      for (let j = i + 1; j < s.length; j++) {
        const key = `${s[i]}-${s[j]}`;
        pc.set(key, (pc.get(key) || 0) + 1);
      }
    }
  }
  return pc;
}

/** Level 4 line generator — balanced lines from the top pool (deterministic). */
function generateLines(
  scores: ScoredNum[],
  sumP25: number,
  sumP75: number,
  maxNum: number,
  numCount: number,
): { numbers: number[]; score: number }[] {
  const sorted = [...scores].sort((a, b) => b.score - a.score);
  const pool = sorted.slice(0, 16);
  const scoreOf = new Map(sorted.map(s => [s.n, s.score]));
  const sectorSize = Math.ceil(maxNum / 6);
  const rnd = mulberry32(42);
  const lines: { numbers: number[]; score: number }[] = [];
  const used = new Set<string>();

  for (let li = 0; li < 6; li++) {
    let chosen: number[] | null = null;
    let fallback: number[] | null = null;
    let fallbackQ = -1;
    for (let attempt = 0; attempt < 300 && !chosen; attempt++) {
      // Score + small deterministic jitter → variety between lines without pure randomness
      const jittered = pool
        .map(p => ({ n: p.n, j: p.score + rnd() * 0.12 }))
        .sort((a, b) => b.j - a.j)
        .map(x => x.n);
      const line = jittered.slice(0, numCount).sort((a, b) => a - b);
      const key = line.join('-');
      if (used.has(key)) continue;

      const sum = line.reduce((a, b) => a + b, 0);
      const evens = line.filter(n => n % 2 === 0).length;
      const sectors = new Set(line.map(n => Math.floor((n - 1) / sectorSize))).size;
      let maxRun = 1, run = 1;
      for (let i = 1; i < line.length; i++) {
        if (line[i] === line[i - 1] + 1) { run++; maxRun = Math.max(maxRun, run); } else run = 1;
      }
      const sumOk = sum >= sumP25 && sum <= sumP75;
      const parityOk = evens >= 2 && evens <= numCount - 2;
      const sectorOk = sectors >= 3;
      const runOk = maxRun <= 2;
      const q = (sumOk ? 1 : 0) + (parityOk ? 1 : 0) + (sectorOk ? 1 : 0) + (runOk ? 0.5 : 0);

      if (sumOk && parityOk && sectorOk && runOk) { chosen = line; break; }
      if (q > fallbackQ) { fallbackQ = q; fallback = line; }
    }
    const finalLine = chosen || fallback;
    if (finalLine) {
      used.add(finalLine.join('-'));
      const avg = finalLine.reduce((a, n) => a + (scoreOf.get(n) || 0), 0) / finalLine.length;
      lines.push({ numbers: finalLine, score: Math.round(avg * 100) });
    }
  }
  return lines;
}

/* ────────────────────────── Main engine ────────────────────────── */

export function computeLab(draws: DrawLike[], maxNum: number, numCount: number): LabData {
  const total = draws.length;
  const chrono = [...draws].sort((a, b) => a.drawNumber - b.drawNumber);

  /* ═══ Level 1 — Fundamentos (condensed computeStats) ═══ */
  const full = computeStats(draws, maxNum, numCount);
  const paritySorted = [...full.parity].sort((a, b) => b.count - a.count).slice(0, 2)
    .map(p => ({ evens: p.evens, pct: total > 0 ? Math.round((p.count / total) * 1000) / 10 : 0 }));
  const basics: LabBasics = {
    hot: full.hot.map(f => ({ n: f.n, count: f.count, pct: f.pct })),
    cold: full.cold.map(f => ({ n: f.n, count: f.count, pct: f.pct })),
    overdue: full.overdue.map(f => ({ n: f.n, drawsSince: f.drawsSince })),
    topPairs: full.topPairs.slice(0, 6),
    chains: { avgRepeated: full.chains.avgRepeated, rate: full.chains.rate, maxShared: full.chains.maxShared },
    sums: { avg: full.sums.avg, p25: full.sums.p25, p50: full.sums.p50, p75: full.sums.p75 },
    parityTop: paritySorted,
  };

  /* ═══ Level 2 — Estructura ═══ */
  const pairCounts = buildPairMap(draws);

  // Mates: best co-occurring partners for every number
  const matesByNum: Record<number, { a: number; b: number; count: number }[]> = {};
  for (const key of pairCounts.keys()) {
    const [a, b] = key.split('-').map(Number);
    (matesByNum[a] = matesByNum[a] || []).push({ a, b, count: pairCounts.get(key) as number });
  }
  const mates: Record<number, { n: number; count: number }[]> = {};
  for (let n = 1; n <= maxNum; n++) {
    mates[n] = (matesByNum[n] || [])
      .sort((x, y) => y.count - x.count)
      .slice(0, 6)
      .map(m => ({ n: m.a === n ? m.b : m.a, count: m.count }));
  }

  // Triples
  const tripleCounts = new Map<string, number>();
  for (const d of draws) {
    const s = [...d.numbers].sort((a, b) => a - b);
    for (let i = 0; i < s.length; i++)
      for (let j = i + 1; j < s.length; j++)
        for (let k = j + 1; k < s.length; k++) {
          const key = `${s[i]}-${s[j]}-${s[k]}`;
          tripleCounts.set(key, (tripleCounts.get(key) || 0) + 1);
        }
  }
  const triples = Array.from(tripleCounts.entries())
    .filter(([, c]) => c >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([key, count]) => {
      const [a, b, c] = key.split('-').map(Number);
      return { a, b, c, count };
    });

  // Consecutive runs within a draw
  let drawsWithConsec = 0;
  let consecPairsSum = 0;
  const runDist = new Map<number, number>();
  for (const d of draws) {
    const s = [...d.numbers].sort((a, b) => a - b);
    let pairs = 0;
    let maxRun = 1, run = 1;
    for (let i = 1; i < s.length; i++) {
      if (s[i] === s[i - 1] + 1) { pairs++; run++; maxRun = Math.max(maxRun, run); }
      else run = 1;
    }
    consecPairsSum += pairs;
    if (pairs > 0) drawsWithConsec++;
    runDist.set(maxRun, (runDist.get(maxRun) || 0) + 1);
  }
  const maxRunKey = Math.max(4, ...Array.from(runDist.keys()), 1);
  const consecutive = {
    pctDrawsWith: total > 0 ? Math.round((drawsWithConsec / total) * 1000) / 10 : 0,
    avgPairs: total > 0 ? round2(consecPairsSum / total) : 0,
    dist: Array.from({ length: maxRunKey }, (_, i) => ({ run: i + 1, count: runDist.get(i + 1) || 0 })),
  };

  // Sector coverage (6 sectors, matching the DNA analyzer sectorization)
  const sectorSize = Math.ceil(maxNum / 6);
  const sectorCount = new Map<number, number>();
  for (const d of draws) for (const n of d.numbers) {
    const s = Math.min(5, Math.floor((n - 1) / sectorSize));
    sectorCount.set(s, (sectorCount.get(s) || 0) + 1);
  }
  const sectors = Array.from({ length: 6 }, (_, s) => {
    const start = s * sectorSize + 1;
    const end = Math.min(maxNum, (s + 1) * sectorSize);
    const count = sectorCount.get(s) || 0;
    const size = end - start + 1;
    return {
      label: `${start}-${end}`,
      avgPerDraw: total > 0 ? round2(count / total) : 0,
      expectedAvg: round2((numCount * size) / maxNum),
      pct: total > 0 ? Math.round((count / (total * numCount)) * 1000) / 10 : 0,
      expectedPct: Math.round((size / maxNum) * 1000) / 10,
    };
  });

  // Spread (max - min per draw)
  const spreads = draws.map(d => Math.max(...d.numbers) - Math.min(...d.numbers)).sort((a, b) => a - b);
  const spread = {
    avg: spreads.length ? Math.round((spreads.reduce((a, b) => a + b, 0) / spreads.length) * 10) / 10 : 0,
    min: spreads[0] ?? 0,
    max: spreads[spreads.length - 1] ?? 0,
  };

  const structure: LabStructure = { mates, triples, consecutive, sectors, spread };

  /* ═══ Level 3 — Tendencias ═══ */
  // Overdue index (uses full computeStats frequency data)
  const gapIndex = [...full.frequency]
    .filter(f => f.count > 0)
    .map(f => ({ n: f.n, drawsSince: f.drawsSince, avgInterval: f.avgInterval, ratio: f.avgInterval > 0 ? round2(f.drawsSince / f.avgInterval) : 0 }))
    .sort((a, b) => b.ratio - a.ratio)
    .slice(0, 12);

  // Sum timeline (last 40 draws, newest last) + MA10
  const tail = chrono.slice(-40);
  const timeline = tail.map((d, i) => {
    const sum = d.numbers.reduce((a, b) => a + b, 0);
    const windowStart = Math.max(0, i - 9);
    const window = tail.slice(windowStart, i + 1);
    const ma = window.reduce((a, x) => a + x.numbers.reduce((p, q) => p + q, 0), 0) / window.length;
    return { drawNumber: d.drawNumber, drawDate: d.drawDate, sum, ma: Math.round(ma) };
  });

  // Trend: last 20 vs previous 20 sums
  const allSums = chrono.map(d => d.numbers.reduce((a, b) => a + b, 0));
  const last20 = allSums.slice(-20);
  const prev20 = allSums.slice(-40, -20);
  const last20Avg = last20.length ? Math.round((last20.reduce((a, b) => a + b, 0) / last20.length) * 10) / 10 : 0;
  const prev20Avg = prev20.length ? Math.round((prev20.reduce((a, b) => a + b, 0) / prev20.length) * 10) / 10 : 0;
  const diffPct = prev20Avg > 0 ? ((last20Avg - prev20Avg) / prev20Avg) * 100 : 0;
  const trend: 'up' | 'down' | 'flat' = diffPct > 3 ? 'up' : diffPct < -3 ? 'down' : 'flat';

  // Weekday behavior
  const wdMap = new Map<number, { sums: number[]; counts: Map<number, number> }>();
  for (const d of chrono) {
    const day = parseDay(d.drawDate);
    if (day < 0) continue;
    const g = wdMap.get(day) || { sums: [], counts: new Map<number, number>() };
    g.sums.push(d.numbers.reduce((a, b) => a + b, 0));
    for (const n of d.numbers) g.counts.set(n, (g.counts.get(n) || 0) + 1);
    wdMap.set(day, g);
  }
  const weekday = Array.from(wdMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([day, g]) => ({
      day,
      draws: g.sums.length,
      avgSum: g.sums.length ? Math.round((g.sums.reduce((a, b) => a + b, 0) / g.sums.length) * 10) / 10 : 0,
      top: Array.from(g.counts.entries()).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([n, count]) => ({ n, count })),
    }));

  // Yearly evolution
  const yrMap = new Map<string, { sums: number[]; counts: Map<number, number> }>();
  for (const d of chrono) {
    const year = d.drawDate.slice(0, 4);
    if (!/^\d{4}$/.test(year)) continue;
    const g = yrMap.get(year) || { sums: [], counts: new Map<number, number>() };
    g.sums.push(d.numbers.reduce((a, b) => a + b, 0));
    for (const n of d.numbers) g.counts.set(n, (g.counts.get(n) || 0) + 1);
    yrMap.set(year, g);
  }
  const yearly = Array.from(yrMap.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([year, g]) => {
      const hot = Array.from(g.counts.entries()).sort((a, b) => b[1] - a[1])[0];
      return {
        year,
        draws: g.sums.length,
        avgSum: g.sums.length ? Math.round((g.sums.reduce((a, b) => a + b, 0) / g.sums.length) * 10) / 10 : 0,
        hotN: hot ? hot[0] : 0,
        hotCount: hot ? hot[1] : 0,
      };
    });

  const trends: LabTrends = { gapIndex, timeline, trend, last20Avg, prev20Avg, weekday, yearly };

  /* ═══ Level 4 — Predicción ═══ */
  const scores = scoreNumbers(chrono, maxNum, numCount, pairCounts);
  const pool = [...scores].sort((a, b) => b.score - a.score).slice(0, 14)
    .map(s => ({
      n: s.n,
      score: Math.round(s.score * 100),
      parts: {
        freq: Math.round(s.parts.freq * 100),
        momentum: Math.round(s.parts.momentum * 100),
        due: Math.round(s.parts.due * 100),
        affinity: Math.round(s.parts.affinity * 100),
      },
    }));
  const lines = generateLines(scores, full.sums.p25, full.sums.p75, maxNum, numCount);
  const prediction: LabPrediction = { weights: W, pool, lines };

  /* ═══ Level 5 — Backtesting walk-forward ═══ */
  const poolSize = 14;
  const trainMin = 80;
  const steps = Math.max(0, Math.min(120, total - trainMin));
  const distMap = new Map<number, number>();
  let hitsSum = 0, ge3 = 0, ge4 = 0;
  let best: LabBacktest['best'] = null;
  const recent: LabBacktest['recent'] = [];

  for (let i = total - steps; i < total; i++) {
    const train = chrono.slice(0, i);
    const pw = Math.min(100, train.length);
    const pc = buildPairMap(train.slice(train.length - pw));
    const stepScores = scoreNumbers(train, maxNum, numCount, pc);
    const stepPool = [...stepScores].sort((a, b) => b.score - a.score).slice(0, poolSize).map(s => s.n).sort((a, b) => a - b);
    const actual = [...chrono[i].numbers].sort((a, b) => a - b);
    const hits = stepPool.filter(n => actual.includes(n)).length;
    hitsSum += hits;
    distMap.set(hits, (distMap.get(hits) || 0) + 1);
    if (hits >= 3) ge3++;
    if (hits >= 4) ge4++;
    if (!best || hits > best.hits) best = { drawNumber: chrono[i].drawNumber, drawDate: chrono[i].drawDate, hits };
    recent.push({ drawNumber: chrono[i].drawNumber, drawDate: chrono[i].drawDate, hits, predicted: stepPool, actual });
  }
  const avgHits = steps > 0 ? round2(hitsSum / steps) : 0;
  const baseline = round2((numCount * poolSize) / maxNum);
  const distLimit = 5;
  const backtest: LabBacktest = {
    steps,
    poolSize,
    avgHits,
    baseline,
    lift: baseline > 0 ? round2(avgHits / baseline) : 0,
    dist: Array.from({ length: distLimit + 1 }, (_, h) => ({ hits: h, count: distMap.get(h) || 0 })),
    pctAtLeast3: steps > 0 ? Math.round((ge3 / steps) * 1000) / 10 : 0,
    pctAtLeast4: steps > 0 ? Math.round((ge4 / steps) * 1000) / 10 : 0,
    best,
    recent: recent.slice(-10),
  };

  return {
    totalDraws: total,
    range: { start: chrono[0]?.drawDate || '', end: chrono[chrono.length - 1]?.drawDate || '' },
    basics,
    structure,
    trends,
    prediction,
    backtest,
  };
}
