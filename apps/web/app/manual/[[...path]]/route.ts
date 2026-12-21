// ユーザーマニュアル (/manual)。
//
// 中身は manual/build.mjs が manual/src/manual.html から作った manual/generated/ の HTML と PDF、
// manual/img/ のスクリーンショット。ログインが要り、ロールで版を出し分ける:
//   - ADMIN / LOCAL_ADMIN / EDITOR: 社内向けの全章版 (staff.html / manual.pdf)
//   - 広告主: 広告主の章だけの版 (advertiser.html / manual-advertiser.pdf)。画像も広告主の章のものだけ
// ADMIN / LOCAL_ADMIN / EDITOR は、店舗に置いておく版 (/manual/store, manual-store.pdf) も開ける。
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { requireUser, isStaffRole } from '@/lib/auth';

export const dynamic = 'force-dynamic';

const MANUAL_DIR = path.join(process.cwd(), 'manual');

// 広告主向けの版が使う画像 (ログイン画面と広告主ポータル)
const ADVERTISER_IMAGES = /^(c01|v\d{2})\.jpg$/;
const IMAGE = /^[a-z]\d{2}\.jpg$/;

function notFound() {
  return new Response('Not Found', { status: 404 });
}

// HTML と PDF はロールで中身が変わる。同じブラウザでアカウントを切り替えても前の版が出ないよう
// キャッシュさせない。画像は中身が変わらないので短くキャッシュしてよい。
const NO_CACHE = 'private, no-store';
const IMAGE_CACHE = 'private, max-age=3600';

async function file(rel: string, type: string, extra: Record<string, string> = {}) {
  try {
    const body = await readFile(path.join(MANUAL_DIR, rel));
    return new Response(new Uint8Array(body), {
      headers: {
        'Content-Type': type,
        'Cache-Control': NO_CACHE,
        'X-Content-Type-Options': 'nosniff',
        ...extra,
      },
    });
  } catch {
    return notFound();
  }
}

export async function GET(_req: Request, { params }: { params: Promise<{ path?: string[] }> }) {
  const user = await requireUser();
  const staff = isStaffRole(user.role);
  const parts = (await params).path ?? [];

  if (parts.length === 0) {
    return file(path.join('generated', staff ? 'staff.html' : 'advertiser.html'), 'text/html; charset=utf-8');
  }

  const [first, second] = parts;

  if (parts.length === 1 && first === 'store') {
    return staff ? file(path.join('generated', 'store.html'), 'text/html; charset=utf-8') : notFound();
  }

  if (parts.length === 1 && first === 'manual-store.pdf') {
    if (!staff) return notFound();
    return file(path.join('generated', first), 'application/pdf', {
      'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent('MatchUp_店舗用マニュアル.pdf')}`,
    });
  }

  if (parts.length === 1 && (first === 'manual.pdf' || first === 'manual-advertiser.pdf')) {
    // 広告主には広告主向けの PDF しか渡さない
    const name = staff ? first : 'manual-advertiser.pdf';
    const download = name === 'manual.pdf' ? 'MatchUp_ユーザーマニュアル.pdf' : 'MatchUp_広告主マニュアル.pdf';
    return file(path.join('generated', name), 'application/pdf', {
      'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(download)}`,
    });
  }

  if (parts.length === 2 && first === 'img' && second && IMAGE.test(second)) {
    if (!staff && !ADVERTISER_IMAGES.test(second)) return notFound();
    return file(path.join('img', second), 'image/jpeg', { 'Cache-Control': IMAGE_CACHE });
  }

  return notFound();
}
