import { NextResponse } from 'next/server';
import { refreshLotto } from '@/lib/lotto-refresh';

async function handle() {
  try {
    const result = await refreshLotto('max');
    return NextResponse.json(result);
  } catch (e) {
    console.error('[refresh-max]', e);
    return NextResponse.json(
      { success: false, error: e instanceof Error ? e.message : 'Error al actualizar' },
      { status: 500 }
    );
  }
}

export async function POST() { return handle(); }
export async function GET() { return handle(); }
