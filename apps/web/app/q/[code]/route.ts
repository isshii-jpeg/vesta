// /q/<code> — サイネージ等に掲出した QR の飛び先。
// 読み取りを記録してから、フォーム (/f/<slug>?q=<code>) か外部 URL へ 302 で送る。
// 記録に失敗しても遷移は止めない (読み取った人を待たせない)。

import { NextResponse, type NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import {
  CODE_RE,
  SCAN_COOKIE,
  VISITOR_COOKIE,
  clientIp,
  formPath,
  hashIp,
  isSafeExternalUrl,
  newVisitorId,
  parseUserAgent,
} from '@/lib/lead-qr';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const { code: raw } = await params;
  const code = raw.toLowerCase();
  if (!CODE_RE.test(code)) return notFound(req);

  const qr = await prisma.leadQr.findUnique({
    where: { code },
    include: { form: { select: { slug: true } } },
  });
  if (!qr) return notFound(req);

  const target = qr.form
    ? new URL(`${formPath(qr.form.slug)}?q=${encodeURIComponent(code)}`, req.nextUrl.origin)
    : qr.targetUrl && isSafeExternalUrl(qr.targetUrl)
      ? new URL(qr.targetUrl)
      : null;
  if (!qr.isActive || !target) {
    return NextResponse.redirect(new URL('/f/closed', req.nextUrl.origin), 302);
  }

  const existingVid = req.cookies.get(VISITOR_COOKIE)?.value;
  const visitorId = existingVid && /^[A-Za-z0-9_-]{8,64}$/.test(existingVid) ? existingVid : newVisitorId();
  const ua = req.headers.get('user-agent') ?? '';
  const device = parseUserAgent(ua);

  let scanId: string | null = null;
  try {
    const scan = await prisma.leadQrScan.create({
      data: {
        qrId: qr.id,
        visitorId,
        deviceType: device.deviceType,
        os: device.os,
        browser: device.browser,
        userAgent: ua.slice(0, 500),
        ipHash: hashIp(clientIp(req.headers)),
        isBot: device.isBot,
      },
      select: { id: true },
    });
    scanId = scan.id;
  } catch (e) {
    console.error('[lead-qr] scan log failed', code, e);
  }

  const res = NextResponse.redirect(target, 302);
  // QR の飛び先はキャッシュさせない (毎回ここを通って数える)
  res.headers.set('Cache-Control', 'no-store');
  if (!device.isBot) {
    res.cookies.set(VISITOR_COOKIE, visitorId, {
      httpOnly: true,
      sameSite: 'lax',
      secure: req.nextUrl.protocol === 'https:',
      path: '/',
      maxAge: 60 * 60 * 24 * 365,
    });
    if (scanId) {
      res.cookies.set(SCAN_COOKIE, `${qr.id}.${scanId}`, {
        httpOnly: true,
        sameSite: 'lax',
        secure: req.nextUrl.protocol === 'https:',
        path: '/f',
        maxAge: 60 * 60 * 24,
      });
    }
  }
  return res;
}

function notFound(req: NextRequest) {
  return NextResponse.redirect(new URL('/f/closed', req.nextUrl.origin), 302);
}
