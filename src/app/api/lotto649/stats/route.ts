import { NextResponse } from 'next/server';
import { getAll649Draws } from '@/lib/lotto-649-store';
import { computeStats } from '@/lib/lotto-stats';

export async function GET() {
  try {
    const draws = await getAll649Draws(false);
    const stats = computeStats(draws, 49, 6);
    return NextResponse.json(stats);
  } catch (e) {
    console.error('[stats-649] Error:', e);
    return NextResponse.json({ error: 'No se pudieron calcular las estadísticas' }, { status: 500 });
  }
}
