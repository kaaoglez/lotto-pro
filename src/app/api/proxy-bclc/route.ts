import { NextRequest, NextResponse } from 'next/server';

/**
 * CORS Proxy for external lottery result sources.
 * Client-side fetcher can use this to download result pages/ZIPs from
 * sources that don't have CORS headers for direct browser access.
 *
 * Only allows whitelisted lottery data domains for security.
 */
const ALLOWED_DOMAINS = [
  'www.playnow.com',
  'playnow.com',
  'ca.lottonumbers.com',
  'www.lottonumbers.com',
  'lottonumbers.com',
  'www.lottomaxnumbers.com',
  'lottomaxnumbers.com',
  'www.lotto.net',
  'lotto.net',
];

export async function GET(request: NextRequest) {
  const url = request.nextUrl.searchParams.get('url');

  if (!url) {
    return NextResponse.json({ error: 'Missing url parameter' }, { status: 400 });
  }

  // Security: only allow BCLC domains
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(url);
  } catch {
    return NextResponse.json({ error: 'Invalid URL' }, { status: 400 });
  }

  if (!ALLOWED_DOMAINS.includes(parsedUrl.hostname)) {
    return NextResponse.json({ error: 'Domain not allowed' }, { status: 403 });
  }

  try {
    console.log('[proxy] Fetching:', url.substring(0, 80));
    const response = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36',
        'Accept': 'text/html, application/zip, application/octet-stream, */*',
      },
      signal: AbortSignal.timeout(30000), // 30s timeout
    });

    if (!response.ok) {
      console.error('[proxy] HTTP error:', response.status);
      return NextResponse.json({ error: `Upstream HTTP ${response.status}` }, { status: response.status });
    }

    const buffer = await response.arrayBuffer();

    const contentType = response.headers.get('content-type') || 'application/octet-stream';
    return new Response(buffer, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Content-Length': String(buffer.byteLength),
        'Cache-Control': 'public, max-age=600', // Cache 10 min
        'Access-Control-Allow-Origin': '*',
      },
    });
  } catch (e) {
    console.error('[proxy] Fetch error:', String(e).substring(0, 120));
    return NextResponse.json({ error: 'Failed to fetch from source' }, { status: 502 });
  }
}

// Handle CORS preflight
export async function OPTIONS() {
  return new Response(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    },
  });
}
