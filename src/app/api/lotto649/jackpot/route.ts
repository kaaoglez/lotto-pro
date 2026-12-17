import { NextResponse } from 'next/server';
import { getJackpot } from '@/lib/jackpot-scraper';

export async function GET(req: Request) {
  const force = new URL(req.url).searchParams.get('force') === '1';
  if (force) console.log('[jackpot-649] Force refresh requested');
  const data = await getJackpot('649', force);
  return NextResponse.json(data);
}
