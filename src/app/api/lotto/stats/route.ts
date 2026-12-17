import { NextResponse } from 'next/server';
import { getAllMaxDraws } from '@/lib/lotto-max-store';
import { computeStats } from '@/lib/lotto-stats';

export async function GET() {
  try {
    const draws = await getAllMaxDraws(false);
    const stats = computeStats(draws, 52, 7);
    return NextResponse.json(stats);
  } catch (e) {
    console.error('[stats-max] Error:', e);
    return NextResponse.json({ error: 'No se pudieron calcular las estadísticas' }, { status: 500 });
  }
}
