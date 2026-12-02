// QR 画像のダウンロード (グローバル管理者のみ)。
// ?format=png|svg &size=<px> &color=navy|black

import { NextResponse, type NextRequest } from 'next/server';
import QRCode from 'qrcode';
import { getCurrentUser } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { publicOrigin, qrShortPath } from '@/lib/lead-qr';

export const dynamic = 'force-dynamic';

const COLORS: Record<string, string> = { black: '#000000', navy: '#0c2340' };

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user || user.role !== 'ADMIN') return new NextResponse('forbidden', { status: 403 });
  const { id } = await params;
  const qr = await prisma.leadQr.findUnique({ where: { id }, select: { code: true } });
  if (!qr) return new NextResponse('not found', { status: 404 });

  const url = `${await publicOrigin()}${qrShortPath(qr.code)}`;
  const format = req.nextUrl.searchParams.get('format') === 'svg' ? 'svg' : 'png';
  const size = Math.min(4096, Math.max(128, Number(req.nextUrl.searchParams.get('size')) || 1024));
  const dark = COLORS[req.nextUrl.searchParams.get('color') ?? ''] ?? COLORS.black!;
  // サイネージは離れた位置・斜めから読まれるので誤り訂正は Q (約 25%) にする
  const opts = { errorCorrectionLevel: 'Q' as const, margin: 2, color: { dark, light: '#ffffff' } };
  const filename = `matchup-qr-${qr.code}.${format}`;
  const disposition = req.nextUrl.searchParams.get('download') === '1' ? `attachment; filename="${filename}"` : 'inline';

  if (format === 'svg') {
    const svg = await QRCode.toString(url, { ...opts, type: 'svg' });
    return new NextResponse(svg, {
      headers: { 'Content-Type': 'image/svg+xml', 'Content-Disposition': disposition, 'Cache-Control': 'private, no-store' },
    });
  }
  const png = await QRCode.toBuffer(url, { ...opts, type: 'png', width: size });
  return new NextResponse(new Uint8Array(png), {
    headers: { 'Content-Type': 'image/png', 'Content-Disposition': disposition, 'Cache-Control': 'private, no-store' },
  });
}
