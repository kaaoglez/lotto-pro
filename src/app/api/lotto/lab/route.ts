import { NextResponse } from 'next/server';
import { getAllMaxDraws } from '@/lib/lotto-max-store';
import { computeLab } from '@/lib/lotto-lab';

export async function GET() {
  try {
    const draws = await getAllMaxDraws(false);
    const lab = computeLab(draws, 52, 7);
    return NextResponse.json(lab);
  } catch (e) {
    console.error('[lab-max] Error:', e);
    return NextResponse.json({ error: 'No se pudo calcular el laboratorio' }, { status: 500 });
  }
}
