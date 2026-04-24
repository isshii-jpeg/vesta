import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';

export const dynamic = 'force-dynamic';

export async function GET() {
  let db: 'up' | 'down' = 'down';
  try {
    await prisma.$queryRaw`SELECT 1`;
    db = 'up';
  } catch {
    db = 'down';
  }

  return NextResponse.json({
    status: db === 'up' ? 'ok' : 'degraded',
    service: 'matchup-web',
    db,
    timestamp: new Date().toISOString(),
  });
}
