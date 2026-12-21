// ユーザーマニュアル (/manual)。
//
// 中身は manual/build.mjs が manual/src/ から作った manual/generated/ の HTML と PDF、
// manual/img/ のスクリーンショット。ログインが要り、ロールで版を出し分ける:
//   - ADMIN (MatchUp 運営): 社内向けの全章版 (staff.html / manual.pdf)。/manual/store で店舗用も見られる
//   - LOCAL_ADMIN / EDITOR (お客様の本部・店舗): 店舗用 (store.html / manual-store.pdf) だけ
//   - 広告主: 広告主向け (advertiser.html / manual-advertiser.pdf) だけ
// 画像も、その人が見られる版に載っているものだけを渡す (generated/images.json)。
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { requireUser, isStaffRole } from '@/lib/auth';
import type { UserRole } from '@prisma/client';

export const dynamic = 'force-dynamic';

const MANUAL_DIR = path.join(process.cwd(), 'manual');
const IMAGE = /^[a-z]\d{2}\.jpg$/;

type Edition = 'staff' | 'store' | 'advertiser';

const EDITIONS: Record<Edition, { html: string; pdf: string; download: string }> = {
  staff: { html: 'staff.html', pdf: 'manual.pdf', download: 'MatchUp_ユーザーマニュアル.pdf' },
  store: { html: 'store.html', pdf: 'manual-store.pdf', download: 'MatchUp_店舗用マニュアル.pdf' },
  advertiser: { html: 'advertiser.html', pdf: 'manual-advertiser.pdf', download: 'MatchUp_広告主マニュアル.pdf' },
};

// その人が開ける版。先頭が /manual で開く版
function editionsFor(role: UserRole): Edition[] {
  if (role === 'ADMIN') return ['staff', 'store'];
  if (isStaffRole(role)) return ['store'];
  return ['advertiser'];
}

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

let imageList: Promise<Record<Edition, string[]>> | null = null;
function imagesByEdition() {
  imageList ??= readFile(path.join(MANUAL_DIR, 'generated', 'images.json'), 'utf8').then(
    (s) => JSON.parse(s) as Record<Edition, string[]>,
  );
  return imageList;
}

export async function GET(_req: Request, { params }: { params: Promise<{ path?: string[] }> }) {
  const user = await requireUser();
  const allowed = editionsFor(user.role);
  const home = allowed[0]!;
  const parts = (await params).path ?? [];
  const [first, second] = parts;

  if (parts.length === 0) {
    return file(path.join('generated', EDITIONS[home].html), 'text/html; charset=utf-8');
  }

  if (parts.length === 1 && first === 'store') {
    if (!allowed.includes('store')) return notFound();
    return file(path.join('generated', EDITIONS.store.html), 'text/html; charset=utf-8');
  }

  if (parts.length === 1 && first?.endsWith('.pdf')) {
    const edition = (Object.keys(EDITIONS) as Edition[]).find((e) => EDITIONS[e].pdf === first);
    if (!edition || !allowed.includes(edition)) return notFound();
    const { pdf, download } = EDITIONS[edition];
    return file(path.join('generated', pdf), 'application/pdf', {
      'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(download)}`,
    });
  }

  if (parts.length === 2 && first === 'img' && second && IMAGE.test(second)) {
    const lists = await imagesByEdition().catch(() => null);
    if (!lists || !allowed.some((e) => lists[e]?.includes(second))) return notFound();
    return file(path.join('img', second), 'image/jpeg', { 'Cache-Control': IMAGE_CACHE });
  }

  return notFound();
}
