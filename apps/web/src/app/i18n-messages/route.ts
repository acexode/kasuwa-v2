import { NextResponse, type NextRequest } from 'next/server';
import { getMessages } from 'next-intl/server';
import { messagesForPath } from '@/i18n/route-messages';

/** The message subset for one route, fetched by the browser on client-side navigation (the root layout only ran for the first page). */
export async function GET(req: NextRequest) {
  const path = req.nextUrl.searchParams.get('path');
  const messages = messagesForPath((await getMessages()) as Record<string, unknown>, path && path.startsWith('/') ? path : null);
  return NextResponse.json(messages, { headers: { 'cache-control': 'private, max-age=3600', vary: 'cookie' } });
}
