import { NextResponse } from 'next/server';
import { getAll649Draws } from '@/lib/lotto-649-store';
import { computeLab } from '@/lib/lotto-lab';

export async function GET() {
  try {
    const draws = await getAll649Draws(false);
    const lab = computeLab(draws, 49, 6);
    return NextResponse.json(lab);
  } catch (e) {
    console.error('[lab-649] Error:', e);
    return NextResponse.json({ error: 'No se pudo calcular el laboratorio' }, { status: 500 });
  }
}
