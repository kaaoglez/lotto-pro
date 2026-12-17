'use client';

/**
 * LabTab — "Laboratorio de Estudio" with 5 analysis levels:
 *   N1 Fundamentos · N2 Estructura · N3 Tendencias · N4 Predicción · N5 Backtest
 * Self-contained: fetches /api/{lottery}/lab on mount.
 */

import { useState, useEffect, useMemo } from 'react';
import { toast } from 'sonner';
import {
  Loader2, FlaskConical, Flame, Snowflake, Clock, Link2, Sigma, Scale, Info,
  Users, Triangle, MoveHorizontal, Grid3X3, TrendingUp, TrendingDown, Minus,
  CalendarDays, CalendarRange, Brain, Sparkles, Copy, Upload, FlaskRound, Target,
  CheckCircle2, BarChart3,
} from 'lucide-react';
import { useI18n } from '@/lib/i18n';

/* ── API types (mirror src/lib/lotto-lab.ts) ── */
interface PoolNum { n: number; score: number; parts: { freq: number; momentum: number; due: number; affinity: number } }
interface LabData {
  totalDraws: number;
  range: { start: string; end: string };
  basics: {
    hot: { n: number; count: number; pct: number }[];
    cold: { n: number; count: number; pct: number }[];
    overdue: { n: number; drawsSince: number }[];
    topPairs: { a: number; b: number; count: number }[];
    chains: { avgRepeated: number; rate: number; maxShared: number };
    sums: { avg: number; p25: number; p50: number; p75: number };
    parityTop: { evens: number; pct: number }[];
  };
  structure: {
    mates: Record<number, { n: number; count: number }[]>;
    triples: { a: number; b: number; c: number; count: number }[];
    consecutive: { pctDrawsWith: number; avgPairs: number; dist: { run: number; count: number }[] };
    sectors: { label: string; avgPerDraw: number; expectedAvg: number; pct: number; expectedPct: number }[];
    spread: { avg: number; min: number; max: number };
  };
  trends: {
    gapIndex: { n: number; drawsSince: number; avgInterval: number; ratio: number }[];
    timeline: { drawNumber: number; drawDate: string; sum: number; ma: number }[];
    trend: 'up' | 'down' | 'flat';
    last20Avg: number;
    prev20Avg: number;
    weekday: { day: number; draws: number; avgSum: number; top: { n: number; count: number }[] }[];
    yearly: { year: string; draws: number; avgSum: number; hotN: number; hotCount: number }[];
  };
  prediction: {
    weights: { freq: number; momentum: number; due: number; affinity: number };
    pool: PoolNum[];
    lines: { numbers: number[]; score: number }[];
  };
  backtest: {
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
  };
}

/* ── Mini ball ── */
function LB({ n, tone = 'default', w = 'w-8 h-8 text-[11px]' }: { n: number; tone?: 'default' | 'hot' | 'cold' | 'due' | 'pick' | 'dim' | 'hit'; w?: string }) {
  const cls: Record<string, string> = {
    default: 'bg-gradient-to-br from-white/10 to-white/5 border border-white/10 text-gray-200',
    hot: 'bg-gradient-to-br from-orange-400 to-red-500 text-black shadow-lg shadow-orange-500/20',
    cold: 'bg-gradient-to-br from-cyan-400/70 to-teal-500/70 text-black',
    due: 'bg-gradient-to-br from-yellow-400 to-amber-500 text-black shadow-lg shadow-amber-500/20',
    pick: 'bg-gradient-to-br from-green-400 to-emerald-600 text-black shadow-lg shadow-green-500/30',
    dim: 'bg-white/5 border border-white/10 text-gray-500',
    hit: 'bg-gradient-to-br from-green-300 to-emerald-500 text-black ring-2 ring-green-400/50',
  };
  return <span className={`${w} ${cls[tone]} rounded-full inline-flex items-center justify-center font-bold tabular-nums shrink-0`} aria-label={`#${n}`}>{n}</span>;
}

function SecTitle({ Ic, color, title, hint }: { Ic: typeof Flame; color: string; title: string; hint?: string }) {
  return (
    <div className="mb-1">
      <div className="flex items-center gap-1.5"><Ic className={`w-4 h-4 ${color}`} /><h3 className="text-sm font-semibold text-white">{title}</h3></div>
      {hint && <p className="text-xs text-gray-500 mt-0.5">{hint}</p>}
    </div>
  );
}

const LEVELS = [
  { k: 1, key: 'lab.l1', color: 'text-green-400', active: 'bg-green-500/15 border-green-400/40 text-green-300' },
  { k: 2, key: 'lab.l2', color: 'text-purple-400', active: 'bg-purple-500/15 border-purple-400/40 text-purple-300' },
  { k: 3, key: 'lab.l3', color: 'text-cyan-400', active: 'bg-cyan-500/15 border-cyan-400/40 text-cyan-300' },
  { k: 4, key: 'lab.l4', color: 'text-amber-400', active: 'bg-amber-500/15 border-amber-400/40 text-amber-300' },
  { k: 5, key: 'lab.l5', color: 'text-rose-400', active: 'bg-rose-500/15 border-rose-400/40 text-rose-300' },
] as const;

export default function LabTab({ apiBase, maxNum, numCount, onLoadLine }: {
  apiBase: string;
  maxNum: number;
  numCount: number;
  onLoadLine: (nums: number[]) => void;
}) {
  const { t } = useI18n();
  const [data, setData] = useState<LabData | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [level, setLevel] = useState<number>(1);
  const [selNum, setSelNum] = useState<number | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const r = await fetch(`${apiBase}/lab`);
        if (!r.ok) throw new Error(String(r.status));
        const d = await r.json();
        if (alive) setData(d);
      } catch {
        if (alive) { setFailed(true); toast.error(t('lab.error')); }
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => { alive = false; };
  }, [apiBase]);

  const copyLine = (nums: number[], id: string) => {
    navigator.clipboard.writeText(nums.join(' - ')).then(() => {
      setCopied(id);
      toast.success(t('toast.copied'));
      setTimeout(() => setCopied(null), 2000);
    }).catch(() => toast.error(t('toast.connectionError')));
  };

  const tlStats = useMemo(() => {
    if (!data) return null;
    const sums = data.trends.timeline.map(p => p.sum);
    return { min: Math.min(...sums), max: Math.max(...sums) };
  }, [data]);

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center py-16 gap-3">
        <Loader2 className="w-8 h-8 text-green-400 animate-spin" />
        <span className="text-sm text-gray-400">{t('lab.loading')}</span>
      </div>
    );
  }
  if (!data) {
    return (
      <div className="flex flex-col items-center justify-center py-16 gap-3">
        <FlaskConical className="w-8 h-8 text-gray-600" />
        <span className="text-sm text-gray-500">{t('lab.error')}</span>
      </div>
    );
  }

  const sel = selNum ?? data.basics.hot[0]?.n ?? 1;
  const selMates = data.structure.mates[sel] || [];
  const maxEven = numCount - 2;
  const card = 'bg-[#141414] border border-white/5 rounded-2xl p-4 sm:p-6';

  return (
    <div className="space-y-5">
      {/* Header + level selector */}
      <div className={card}>
        <div className="flex items-center gap-2 mb-1">
          <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-green-400/20 to-emerald-500/20 flex items-center justify-center shrink-0">
            <FlaskConical className="w-3.5 h-3.5 text-green-400" />
          </div>
          <h2 className="text-sm font-semibold text-white">{t('lab.title')}</h2>
          <span className="ml-auto text-[9px] text-gray-600 uppercase tracking-wider hidden sm:inline">{data.totalDraws.toLocaleString()} · {data.range.start} → {data.range.end}</span>
        </div>
        <p className="text-xs text-gray-500 mb-4">{t('lab.subtitle', { count: data.totalDraws.toLocaleString(), from: data.range.start, to: data.range.end })}</p>
        <div className="grid grid-cols-5 gap-1.5" role="tablist" aria-label={t('lab.title')}>
          {LEVELS.map(l => (
            <button key={l.k} role="tab" aria-selected={level === l.k} onClick={() => setLevel(l.k)}
              className={`flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 px-1.5 sm:px-3 py-2 rounded-xl border text-[10px] sm:text-xs font-bold transition-all min-h-[44px] ${level === l.k ? l.active : 'bg-white/[0.03] border-white/5 text-gray-500 hover:text-gray-300 hover:bg-white/[0.06]'}`}>
              <span className="opacity-70">{t('lab.lvl', { n: l.k })}</span>
              <span className="hidden sm:inline">{t(l.key)}</span>
            </button>
          ))}
        </div>
      </div>

      {/* ═══════════ NIVEL 1 · FUNDAMENTOS ═══════════ */}
      {level === 1 && (
        <div className="space-y-4">
          <div className={card}>
            <SecTitle Ic={FlaskRound} color="text-green-400" title={t('lab.l1Title')} hint={t('lab.l1Hint')} />
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mt-4">
              <div className="p-3 rounded-xl bg-white/[0.03] border border-white/5">
                <div className="flex items-center gap-1.5 mb-3"><Flame className="w-3.5 h-3.5 text-orange-400" /><span className="text-xs font-bold text-white">{t('lab.hot')}</span></div>
                <div className="flex flex-wrap gap-1.5">{data.basics.hot.map(f => (
                  <span key={f.n} className="flex items-center gap-1"><LB n={f.n} tone="hot" /><span className="text-[9px] text-gray-500">{f.count}·{f.pct}%</span></span>
                ))}</div>
              </div>
              <div className="p-3 rounded-xl bg-white/[0.03] border border-white/5">
                <div className="flex items-center gap-1.5 mb-3"><Snowflake className="w-3.5 h-3.5 text-cyan-300" /><span className="text-xs font-bold text-white">{t('lab.cold')}</span></div>
                <div className="flex flex-wrap gap-1.5">{data.basics.cold.map(f => (
                  <span key={f.n} className="flex items-center gap-1"><LB n={f.n} tone="cold" /><span className="text-[9px] text-gray-500">{f.count}·{f.pct}%</span></span>
                ))}</div>
              </div>
              <div className="p-3 rounded-xl bg-white/[0.03] border border-white/5">
                <div className="flex items-center gap-1.5 mb-3"><Clock className="w-3.5 h-3.5 text-yellow-400" /><span className="text-xs font-bold text-white">{t('lab.overdue')}</span></div>
                <div className="flex flex-wrap gap-1.5">{data.basics.overdue.map(f => (
                  <span key={f.n} className="flex items-center gap-1"><LB n={f.n} tone="due" /><span className="text-[9px] text-gray-500">{f.drawsSince}</span></span>
                ))}</div>
              </div>
              <div className="p-3 rounded-xl bg-white/[0.03] border border-white/5">
                <div className="flex items-center gap-1.5 mb-3"><Link2 className="w-3.5 h-3.5 text-purple-400" /><span className="text-xs font-bold text-white">{t('lab.pairs')}</span></div>
                <div className="space-y-1.5">{data.basics.topPairs.slice(0, 4).map(p => (
                  <div key={`${p.a}-${p.b}`} className="flex items-center gap-2">
                    <div className="flex gap-1"><LB n={p.a} w="w-7 h-7 text-[10px]" /><LB n={p.b} w="w-7 h-7 text-[10px]" /></div>
                    <span className="text-[9px] text-gray-500">{p.count}× {t('lab.timesX')}</span>
                  </div>
                ))}</div>
              </div>
              <div className="p-3 rounded-xl bg-white/[0.03] border border-white/5">
                <div className="flex items-center gap-1.5 mb-3"><Sigma className="w-3.5 h-3.5 text-emerald-400" /><span className="text-xs font-bold text-white">{t('lab.chains')}</span></div>
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div><div className="text-lg font-black text-emerald-400">{data.basics.chains.avgRepeated}</div><div className="text-[9px] text-gray-500">{t('lab.chainsAvg')}</div></div>
                  <div><div className="text-lg font-black text-yellow-400">{data.basics.chains.rate}%</div><div className="text-[9px] text-gray-500">{t('lab.chainsRate')}</div></div>
                  <div><div className="text-lg font-black text-orange-400">{data.basics.chains.maxShared}</div><div className="text-[9px] text-gray-500">max</div></div>
                </div>
              </div>
              <div className="p-3 rounded-xl bg-white/[0.03] border border-white/5">
                <div className="flex items-center gap-1.5 mb-3"><Scale className="w-3.5 h-3.5 text-amber-400" /><span className="text-xs font-bold text-white">{t('lab.typicalSum')}</span></div>
                <div className="text-center">
                  <div className="text-lg font-black text-white">{data.basics.sums.p25} – {data.basics.sums.p75}</div>
                  <div className="text-[9px] text-gray-500">P50 = {data.basics.sums.p50} · {t('stats.sumsAvg')} = {data.basics.sums.avg}</div>
                </div>
                {data.basics.parityTop.length > 0 && (
                  <div className="text-center mt-2 pt-2 border-t border-white/5">
                    <span className="text-[9px] text-gray-500 uppercase tracking-wider">{t('lab.parityLeader')}: </span>
                    <span className="text-xs font-bold text-rose-300">{data.basics.parityTop[0].evens}P / {numCount - data.basics.parityTop[0].evens}I · {data.basics.parityTop[0].pct}%</span>
                  </div>
                )}
              </div>
            </div>
            <div className="flex items-start gap-2 mt-4 p-3 rounded-xl bg-amber-500/5 border border-amber-500/10">
              <Info className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
              <p className="text-[11px] text-amber-200/70">{t('lab.l1Disclaimer')}</p>
            </div>
          </div>
        </div>
      )}

      {/* ═══════════ NIVEL 2 · ESTRUCTURA ═══════════ */}
      {level === 2 && (
        <div className="space-y-4">
          <div className={card}>
            <SecTitle Ic={Users} color="text-purple-400" title={t('lab.matesTitle')} hint={t('lab.matesHint')} />
            <div className="flex gap-1 overflow-x-auto pb-2 mt-4 -mx-1 px-1" role="listbox" aria-label={t('lab.matesTitle')}>
              {Array.from({ length: maxNum }, (_, i) => i + 1).map(n => (
                <button key={n} role="option" aria-selected={sel === n} onClick={() => setSelNum(n)}
                  className={`w-8 h-8 shrink-0 rounded-full text-[10px] font-bold transition-all ${sel === n ? 'bg-purple-500 text-black scale-110' : 'bg-white/5 text-gray-400 hover:bg-white/10'}`}>{n}</button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2.5 mt-3 p-3 rounded-xl bg-purple-500/5 border border-purple-500/10">
              <LB n={sel} tone="pick" w="w-10 h-10 text-sm" />
              <span className="text-gray-600">+</span>
              {selMates.length > 0 ? selMates.map(m => (
                <span key={m.n} className="flex items-center gap-1"><LB n={m.n} tone="default" /><span className="text-[9px] text-gray-500">{m.count}</span></span>
              )) : <span className="text-xs text-gray-600">—</span>}
              {selMates[0] && (
                <span className="ml-auto text-[10px] text-purple-300/80 font-medium">
                  #{selMates[0].n} · {selMates[0].count} {t('lab.matesShared')}
                </span>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className={card}>
              <SecTitle Ic={Triangle} color="text-purple-400" title={t('lab.triplesTitle')} hint={t('lab.triplesHint')} />
              <div className="space-y-2 mt-4">
                {data.structure.triples.map((tr, i) => (
                  <div key={i} className="flex items-center gap-2">
                    <div className="flex gap-1"><LB n={tr.a} w="w-7 h-7 text-[10px]" /><LB n={tr.b} w="w-7 h-7 text-[10px]" /><LB n={tr.c} w="w-7 h-7 text-[10px]" /></div>
                    <div className="flex-1 h-1.5 rounded-full bg-white/5 overflow-hidden"><div className="h-full rounded-full bg-gradient-to-r from-purple-400 to-fuchsia-500" style={{ width: `${(tr.count / data.structure.triples[0].count) * 100}%` }} /></div>
                    <span className="text-[10px] text-gray-400 font-mono w-8 text-right">{tr.count}×</span>
                  </div>
                ))}
              </div>
            </div>

            <div className={card}>
              <SecTitle Ic={MoveHorizontal} color="text-purple-400" title={t('lab.consecTitle')} hint={t('lab.consecHint')} />
              <div className="grid grid-cols-2 gap-3 mt-4 mb-4">
                <div className="p-3 rounded-xl bg-white/[0.03] border border-white/5 text-center">
                  <div className="text-2xl font-black text-purple-300">{data.structure.consecutive.pctDrawsWith}%</div>
                  <div className="text-[9px] text-gray-500 mt-1">{t('lab.consecPct')}</div>
                </div>
                <div className="p-3 rounded-xl bg-white/[0.03] border border-white/5 text-center">
                  <div className="text-2xl font-black text-fuchsia-300">{data.structure.consecutive.avgPairs}</div>
                  <div className="text-[9px] text-gray-500 mt-1">{t('lab.consecAvg')}</div>
                </div>
              </div>
              <p className="text-[10px] text-gray-500 uppercase tracking-wider mb-2">{t('lab.consecDist')}</p>
              <div className="flex flex-col gap-1.5">
                {data.structure.consecutive.dist.map(d => {
                  const maxC = Math.max(...data.structure.consecutive.dist.map(x => x.count)) || 1;
                  return (
                    <div key={d.run} className="flex items-center gap-2">
                      <span className="text-[10px] text-gray-400 w-24 shrink-0">{d.run === 1 ? t('lab.consecRun1') : t('lab.consecRunN', { n: d.run })}</span>
                      <div className="flex-1 h-2 rounded-full bg-white/5 overflow-hidden"><div className="h-full rounded-full bg-gradient-to-r from-purple-400/70 to-fuchsia-500/70" style={{ width: `${(d.count / maxC) * 100}%` }} /></div>
                      <span className="text-[10px] text-gray-500 w-12 text-right font-mono">{d.count}</span>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className={card}>
              <SecTitle Ic={Grid3X3} color="text-purple-400" title={t('lab.sectorsTitle')} hint={t('lab.sectorsHint')} />
              <div className="flex flex-col gap-2 mt-4">
                {data.structure.sectors.map(s => {
                  const maxPct = Math.max(...data.structure.sectors.map(x => x.pct), ...data.structure.sectors.map(x => x.expectedPct)) * 1.15 || 1;
                  return (
                    <div key={s.label}>
                      <div className="flex items-center justify-between text-[10px] mb-1">
                        <span className="text-gray-300 font-bold">{s.label}</span>
                        <span className="text-gray-500 font-mono">{s.avgPerDraw} <span className="text-gray-600">/ {s.expectedAvg} {t('lab.spreadAvg')}</span></span>
                      </div>
                      <div className="relative h-3 rounded-full bg-white/5 overflow-hidden">
                        <div className={`h-full rounded-full ${s.pct >= s.expectedPct ? 'bg-gradient-to-r from-purple-400 to-fuchsia-500' : 'bg-gradient-to-r from-gray-500 to-gray-600'}`} style={{ width: `${(s.pct / maxPct) * 100}%` }} />
                        <div className="absolute top-0 bottom-0 w-[2px] bg-white/40" style={{ left: `${(s.expectedPct / maxPct) * 100}%` }} title={`${t('lab.spreadAvg')}: ${s.expectedPct}%`} />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className={card}>
              <SecTitle Ic={MoveHorizontal} color="text-purple-400" title={t('lab.spreadTitle')} hint={t('lab.spreadHint')} />
              <div className="grid grid-cols-3 gap-3 mt-4 text-center">
                <div className="p-3 rounded-xl bg-white/[0.03] border border-white/5"><div className="text-2xl font-black text-purple-300">{data.structure.spread.avg}</div><div className="text-[9px] text-gray-500">{t('lab.spreadAvg')}</div></div>
                <div className="p-3 rounded-xl bg-white/[0.03] border border-white/5"><div className="text-2xl font-black text-gray-300">{data.structure.spread.min}</div><div className="text-[9px] text-gray-500">min</div></div>
                <div className="p-3 rounded-xl bg-white/[0.03] border border-white/5"><div className="text-2xl font-black text-gray-300">{data.structure.spread.max}</div><div className="text-[9px] text-gray-500">max</div></div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ═══════════ NIVEL 3 · TENDENCIAS ═══════════ */}
      {level === 3 && (
        <div className="space-y-4">
          <div className={card}>
            <SecTitle Ic={Clock} color="text-cyan-400" title={t('lab.gapTitle')} hint={t('lab.gapHint')} />
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 mt-4">
              {data.trends.gapIndex.map(g => {
                const status = g.ratio >= 1.5 ? 'due' : g.ratio >= 1 ? 'high' : 'norm';
                const chip = status === 'due' ? 'bg-red-500/15 text-red-400 border-red-500/30' : status === 'high' ? 'bg-amber-500/15 text-amber-400 border-amber-500/30' : 'bg-white/5 text-gray-400 border-white/10';
                return (
                  <div key={g.n} className="flex items-center gap-2.5 p-2.5 rounded-xl bg-white/[0.03] border border-white/5">
                    <LB n={g.n} tone={status === 'due' ? 'due' : 'default'} w="w-9 h-9 text-xs" />
                    <div className="min-w-0 flex-1">
                      <div className="text-[10px] text-gray-500">{t('lab.gapColSince')}: <b className="text-gray-300">{g.drawsSince}</b> · {t('lab.gapColInt')}: <b className="text-gray-300">{g.avgInterval}</b></div>
                      <div className="text-lg font-black leading-tight text-white tabular-nums">{g.ratio.toFixed(2)}</div>
                    </div>
                    <span className={`text-[8px] px-1.5 py-0.5 rounded border font-bold tracking-wider shrink-0 ${chip}`}>{status === 'due' ? t('lab.gapDue') : status === 'high' ? t('lab.gapHigh') : t('lab.gapNorm')}</span>
                  </div>
                );
              })}
            </div>
          </div>

          <div className={card}>
            <SecTitle Ic={TrendingUp} color="text-cyan-400" title={t('lab.timelineTitle')} hint={t('lab.timelineHint')} />
            <div className="flex flex-wrap items-center gap-2 mt-3 mb-4">
              <span className="flex items-center gap-1 px-2 py-1 rounded bg-white/5 text-[10px] text-gray-400">
                {data.trends.trend === 'up' ? <TrendingUp className="w-3.5 h-3.5 text-green-400" /> : data.trends.trend === 'down' ? <TrendingDown className="w-3.5 h-3.5 text-red-400" /> : <Minus className="w-3.5 h-3.5 text-gray-400" />}
                {data.trends.trend === 'up' ? t('lab.trendUp') : data.trends.trend === 'down' ? t('lab.trendDown') : t('lab.trendFlat')}
              </span>
              <span className="px-2 py-1 rounded bg-white/5 text-[10px] text-gray-400">{t('lab.last20')}: <b className="text-gray-200">{data.trends.last20Avg}</b></span>
              <span className="px-2 py-1 rounded bg-white/5 text-[10px] text-gray-400">{t('lab.prev20')}: <b className="text-gray-200">{data.trends.prev20Avg}</b></span>
            </div>
            <div className="flex items-end gap-[2px] sm:gap-1 h-28">
              {data.trends.timeline.map(p => {
                const range = (tlStats?.max ?? 1) - (tlStats?.min ?? 0) || 1;
                const h = Math.max(6, ((p.sum - (tlStats?.min ?? 0)) / range) * 100);
                const inRange = p.sum >= data.basics.sums.p25 && p.sum <= data.basics.sums.p75;
                return (
                  <div key={p.drawNumber} className="flex-1 min-w-0 flex flex-col justify-end h-full group relative" title={`#${p.drawNumber} · ${p.drawDate} · Σ${p.sum} · MA10 ${p.ma}`}>
                    <div className={`w-full rounded-t ${inRange ? 'bg-gradient-to-t from-emerald-600/70 to-emerald-400/80' : 'bg-gradient-to-t from-gray-600/60 to-gray-500/70'}`} style={{ height: `${h}%` }} />
                  </div>
                );
              })}
            </div>
            <div className="flex justify-between text-[9px] text-gray-600 mt-1">
              <span>#{data.trends.timeline[0]?.drawNumber}</span>
              <span>#{data.trends.timeline[data.trends.timeline.length - 1]?.drawNumber}</span>
            </div>
          </div>

          <div className={card}>
            <SecTitle Ic={CalendarDays} color="text-cyan-400" title={t('lab.weekdayTitle')} hint={t('lab.weekdayHint')} />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-4">
              {data.trends.weekday.map(wd => (
                <div key={wd.day} className="p-3 rounded-xl bg-white/[0.03] border border-white/5">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-sm font-bold text-cyan-300">{t(`lab.day${wd.day}`)}</span>
                    <span className="text-[9px] text-gray-500">{t('lab.weekdayDraws', { n: wd.draws.toLocaleString() })}</span>
                  </div>
                  <div className="text-[10px] text-gray-500 mb-2">{t('lab.weekdayAvgSum')}: <b className="text-gray-300">{wd.avgSum}</b></div>
                  <div className="flex items-center gap-2">
                    <span className="text-[9px] text-gray-600 uppercase tracking-wider">{t('lab.weekdayTop')}:</span>
                    <div className="flex gap-1">{wd.top.map(x => <LB key={x.n} n={x.n} tone="default" w="w-7 h-7 text-[10px]" />)}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className={card}>
            <SecTitle Ic={CalendarRange} color="text-cyan-400" title={t('lab.yearlyTitle')} hint={t('lab.yearlyHint')} />
            <div className="mt-4 max-h-96 overflow-y-auto lab-scroll">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-[#141414]">
                  <tr className="text-[9px] uppercase tracking-wider text-gray-600">
                    <th className="text-left py-2 font-medium">{t('lab.year')}</th>
                    <th className="text-right py-2 font-medium">{t('lab.draws')}</th>
                    <th className="text-right py-2 font-medium">{t('lab.avgSum')}</th>
                    <th className="text-right py-2 font-medium">{t('lab.star')}</th>
                  </tr>
                </thead>
                <tbody>
                  {[...data.trends.yearly].reverse().map(y => (
                    <tr key={y.year} className="border-t border-white/5">
                      <td className="py-2 font-bold text-gray-300">{y.year}</td>
                      <td className="py-2 text-right text-gray-400 font-mono">{y.draws}</td>
                      <td className="py-2 text-right text-gray-400 font-mono">{y.avgSum}</td>
                      <td className="py-2 text-right"><span className="inline-flex items-center gap-1.5"><LB n={y.hotN} tone="due" w="w-6 h-6 text-[9px]" /><span className="text-[10px] text-gray-500">{y.hotCount}×</span></span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ═══════════ NIVEL 4 · PREDICCIÓN ═══════════ */}
      {level === 4 && (
        <div className="space-y-4">
          <div className={card}>
            <SecTitle Ic={Brain} color="text-amber-400" title={t('lab.l4Title')} hint={t('lab.l4Hint')} />
            <div className="flex flex-wrap gap-2 mt-3">
              {[
                { label: t('lab.signalFreq'), w: data.prediction.weights.freq },
                { label: t('lab.signalMomentum'), w: data.prediction.weights.momentum },
                { label: t('lab.signalDue'), w: data.prediction.weights.due },
                { label: t('lab.signalAffinity'), w: data.prediction.weights.affinity },
              ].map(x => (
                <span key={x.label} className="px-2 py-1 rounded-lg bg-amber-500/10 border border-amber-500/20 text-[10px] text-amber-200/80 font-medium">{x.label} · {Math.round(x.w * 100)}%</span>
              ))}
            </div>
          </div>

          <div className={card}>
            <SecTitle Ic={Target} color="text-amber-400" title={t('lab.poolTitle')} hint={t('lab.poolHint')} />
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-2 mt-4">
              {data.prediction.pool.map((p, i) => (
                <div key={p.n} className={`p-2.5 rounded-xl border text-center ${i < 7 ? 'bg-amber-500/5 border-amber-500/20' : 'bg-white/[0.03] border-white/5'}`}>
                  <LB n={p.n} tone={i < 7 ? 'due' : 'default'} w="w-10 h-10 text-sm mx-auto" />
                  <div className="text-sm font-black text-white mt-1.5">{p.score}</div>
                  <div className="text-[8px] text-gray-600 font-mono">{p.parts.freq}/{p.parts.momentum}/{p.parts.due}/{p.parts.affinity}</div>
                </div>
              ))}
            </div>
          </div>

          <div className={card}>
            <SecTitle Ic={Sparkles} color="text-amber-400" title={t('lab.linesTitle')} hint={t('lab.linesHint', { maxEven })} />
            <div className="space-y-2 mt-4">
              {data.prediction.lines.map((line, i) => (
                <div key={i} className="flex items-center gap-2 p-3 rounded-xl bg-white/[0.03] hover:bg-white/[0.05] transition-colors group">
                  <span className="text-[10px] text-gray-600 font-mono w-5 shrink-0">{i + 1}.</span>
                  <div className="flex gap-1 sm:gap-2 flex-1 min-w-0 flex-wrap sm:flex-nowrap justify-center sm:justify-start">
                    {line.numbers.map(n => <LB key={n} n={n} tone="pick" w="w-8 h-8 text-xs" />)}
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="text-[10px] font-bold text-amber-400 font-mono">{line.score}</span>
                    <button onClick={() => onLoadLine(line.numbers)} aria-label={t('lab.loadDna')} title={t('lab.loadDna')}
                      className="p-1.5 rounded-lg bg-white/5 hover:bg-amber-500/20 text-gray-400 hover:text-amber-400 transition-all"><Upload className="w-3.5 h-3.5" /></button>
                    <button onClick={() => copyLine(line.numbers, `l${i}`)} aria-label={t('lab.copy')} title={t('lab.copy')}
                      className="p-1.5 rounded-lg bg-white/5 hover:bg-amber-500/20 text-gray-400 hover:text-amber-400 transition-all">
                      {copied === `l${i}` ? <CheckCircle2 className="w-3.5 h-3.5 text-amber-400" /> : <Copy className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ═══════════ NIVEL 5 · BACKTESTING ═══════════ */}
      {level === 5 && (
        <div className="space-y-4">
          <div className={card}>
            <SecTitle Ic={FlaskConical} color="text-rose-400" title={t('lab.l5Title')} hint={t('lab.l5Hint', { count: data.backtest.steps })} />
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 mt-4">
              <div className="p-3 rounded-xl bg-white/[0.03] border border-white/5 text-center"><div className="text-2xl font-black text-white">{data.backtest.steps}</div><div className="text-[9px] text-gray-500 mt-1">{t('lab.btSteps')}</div></div>
              <div className="p-3 rounded-xl bg-white/[0.03] border border-white/5 text-center"><div className="text-2xl font-black text-rose-300">{data.backtest.avgHits}</div><div className="text-[9px] text-gray-500 mt-1">{t('lab.btAvgHits')}</div></div>
              <div className="p-3 rounded-xl bg-white/[0.03] border border-white/5 text-center"><div className="text-2xl font-black text-gray-400">{data.backtest.baseline}</div><div className="text-[9px] text-gray-500 mt-1">{t('lab.btBaseline')}</div></div>
              <div className={`p-3 rounded-xl border text-center ${data.backtest.lift > 1.1 ? 'bg-green-500/10 border-green-500/30' : 'bg-white/[0.03] border-white/5'}`}><div className={`text-2xl font-black ${data.backtest.lift > 1.1 ? 'text-green-400' : 'text-gray-300'}`}>{data.backtest.lift.toFixed(2)}</div><div className="text-[9px] text-gray-500 mt-1">{t('lab.btLift')}</div></div>
              <div className="p-3 rounded-xl bg-white/[0.03] border border-white/5 text-center"><div className="text-2xl font-black text-amber-400">{data.backtest.pctAtLeast3}%</div><div className="text-[9px] text-gray-500 mt-1">{t('lab.btPct3')}</div></div>
              <div className="p-3 rounded-xl bg-white/[0.03] border border-white/5 text-center"><div className="text-2xl font-black text-orange-400">{data.backtest.pctAtLeast4}%</div><div className="text-[9px] text-gray-500 mt-1">{t('lab.btPct4')}</div></div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className={card}>
              <SecTitle Ic={BarChart3} color="text-rose-400" title={t('lab.btDist')} />
              <div className="flex flex-col gap-2 mt-4">
                {data.backtest.dist.map(d => {
                  const maxC = Math.max(...data.backtest.dist.map(x => x.count)) || 1;
                  return (
                    <div key={d.hits} className="flex items-center gap-2">
                      <span className="text-[11px] text-gray-400 w-10 shrink-0 font-mono">{d.hits} hit</span>
                      <div className="flex-1 h-3 rounded-full bg-white/5 overflow-hidden">
                        <div className={`h-full rounded-full ${d.hits >= 3 ? 'bg-gradient-to-r from-rose-400 to-red-500' : 'bg-gradient-to-r from-gray-500 to-gray-600'}`} style={{ width: `${(d.count / maxC) * 100}%` }} />
                      </div>
                      <span className="text-[10px] text-gray-500 w-10 text-right font-mono">{d.count}</span>
                    </div>
                  );
                })}
              </div>
              {data.backtest.best && (
                <div className="mt-4 p-3 rounded-xl bg-rose-500/5 border border-rose-500/10 text-[11px] text-gray-400">
                  🏆 {t('lab.btRecent').split(' ')[0]}: <b className="text-rose-300">{data.backtest.best.hits} hits</b> · #{data.backtest.best.drawNumber} · {data.backtest.best.drawDate}
                </div>
              )}
            </div>

            <div className={card}>
              <SecTitle Ic={FlaskConical} color="text-rose-400" title={t('lab.btRecent')} />
              <div className="space-y-2 mt-4 max-h-96 overflow-y-auto lab-scroll">
                {[...data.backtest.recent].reverse().map(r => (
                  <div key={r.drawNumber} className="p-2.5 rounded-xl bg-white/[0.03] border border-white/5">
                    <div className="flex items-center gap-2 mb-1.5">
                      <span className="text-[10px] font-bold text-gray-400">#{r.drawNumber}</span>
                      <span className="text-[9px] text-gray-600">{r.drawDate}</span>
                      <span className={`ml-auto text-[10px] font-black px-1.5 py-0.5 rounded ${r.hits >= 3 ? 'bg-green-500/15 text-green-400' : 'bg-white/5 text-gray-400'}`}>{r.hits} {t('lab.btHits')}</span>
                    </div>
                    <div className="flex items-center gap-1 flex-wrap">
                      {r.predicted.map(n => (
                        <LB key={`p${n}`} n={n} tone={r.actual.includes(n) ? 'hit' : 'dim'} w="w-6 h-6 text-[9px]" />
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="flex items-start gap-2 p-4 rounded-2xl bg-rose-500/5 border border-rose-500/10">
            <Info className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <p className="text-[11px] text-rose-200/70">{t('lab.btNote')}</p>
          </div>
        </div>
      )}
    </div>
  );
}
