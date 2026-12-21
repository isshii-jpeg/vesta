#!/usr/bin/env node
// ユーザーマニュアルのビルド。
//
//   node manual/build.mjs        (apps/web で実行)
//
// manual/src/manual.html から 3 つの版を作る:
//   staff       社内向けの全章版
//   advertiser  広告主の章だけの版
//   store       店舗に置いておく版 (はじめに・簡単ガイド・ローカル管理者・店舗管理者・現地スタッフ・トラブル対応)
// 原稿の <!--tag-->…<!--/tag--> は、その版の tags に tag が無ければ消える。tag の意味:
//   staff = 全章版と店舗用、full = 全章版だけ、store = 店舗用だけ、nostore = 店舗用以外、adv = 広告主版だけ
// 各版について
//   - 章・節の番号、図番号、目次を入れた HTML
//   - その HTML を Chrome で印刷した A4 の PDF (目次にページ番号入り)
// を manual/generated/ に書き出す。Web 版 (/manual) はその HTML をそのまま返す。
//
// 必要なもの: Google Chrome (CHROME で場所を変えられる) と pdftotext (poppler)。
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(fileURLToPath(import.meta.url));
const DIST = join(ROOT, 'generated');
const CHROME =
  process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

const TAGS = ['staff', 'full', 'store', 'nostore', 'adv'];
const VARIANTS = [
  { key: 'staff', tags: ['staff', 'full', 'nostore'], html: 'staff.html', pdf: 'manual.pdf' },
  { key: 'advertiser', tags: ['adv', 'nostore'], html: 'advertiser.html', pdf: 'manual-advertiser.pdf' },
  // 店舗用はお客様 (本部・店舗) 向け。本文は src/store-body.html で、manual.html の BODY と差し替える
  { key: 'store', tags: ['staff', 'store'], body: 'store-body.html', html: 'store.html', pdf: 'manual-store.pdf' },
];

// ---- Fire TV スティックのリモコンの図 (自作のイラスト) --------------------------------
// 原稿の <remote keys="select=決定 dpad=選ぶ"></remote> を、指定したボタンを色付けして
// 右に説明を引き出した SVG に置き換える。
const REMOTE_KEYS = {
  power: { x: 90, y: 62, ly: 62 },
  mic: { x: 90, y: 112, ly: 112 },
  dpad: { x: 128, y: 190, ly: 160 },
  select: { x: 90, y: 214, ly: 214 },
  back: { x: 54, y: 300, ly: 268 },
  home: { x: 90, y: 300, ly: 298 },
  menu: { x: 126, y: 300, ly: 328 },
  play: { x: 90, y: 350, ly: 360 },
  vol: { x: 90, y: 425, ly: 418 },
  mute: { x: 126, y: 425, ly: 452 },
};

function remoteSvg(spec) {
  const marks = {};
  for (const m of spec.matchAll(/(\w+)=([^\s]+)/g)) marks[m[1]] = m[2].replace(/_/g, ' ');
  const on = (k) => k in marks;
  const fill = (k) => (on(k) ? '#f59e0b' : '#3a3f47');
  const ink = (k) => (on(k) ? '#111' : '#e5e7eb');
  const btn = (k, r) => `<circle cx="${REMOTE_KEYS[k].x}" cy="${REMOTE_KEYS[k].y}" r="${r}" fill="${fill(k)}"${on(k) ? ' stroke="#fff" stroke-width="2"' : ''}/>`;
  const p = [];
  p.push('<rect x="22" y="12" width="136" height="536" rx="64" fill="#1f2328"/>');
  p.push('<rect x="22" y="12" width="136" height="536" rx="64" fill="none" stroke="#0b0d10" stroke-width="2"/>');
  // 電源
  p.push(btn('power', 13), `<path d="M90 55v8M84.5 58.5a8 8 0 1 0 11 0" fill="none" stroke="${ink('power')}" stroke-width="2.2" stroke-linecap="round"/>`);
  // 音声 (マイク)
  p.push(btn('mic', 15), `<rect x="86" y="104" width="8" height="12" rx="4" fill="${ink('mic')}"/><path d="M83 113a7 7 0 0 0 14 0M90 120v3" fill="none" stroke="${ink('mic')}" stroke-width="1.8"/>`);
  // 方向キー (リング) と決定
  p.push(`<circle cx="90" cy="214" r="56" fill="${fill('dpad')}"${on('dpad') ? ' stroke="#fff" stroke-width="2"' : ''}/>`);
  for (const [dx, dy, rot] of [[0, -42, 0], [42, 0, 90], [0, 42, 180], [-42, 0, 270]]) {
    p.push(`<path d="M-6 3L0 -4L6 3Z" transform="translate(${90 + dx} ${214 + dy}) rotate(${rot})" fill="${ink('dpad')}"/>`);
  }
  p.push(`<circle cx="90" cy="214" r="25" fill="${on('select') ? '#f59e0b' : '#2a2e35'}" stroke="${on('select') ? '#fff' : '#1f2328'}" stroke-width="${on('select') ? 2 : 3}"/>`);
  // 戻る・ホーム・メニュー
  p.push(btn('back', 14), `<path d="M49 300h10a4 4 0 0 1 0 8h-6M53 296l-4 4 4 4" fill="none" stroke="${ink('back')}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`);
  p.push(btn('home', 14), `<path d="M83 301l7-6 7 6v7h-14z" fill="none" stroke="${ink('home')}" stroke-width="2" stroke-linejoin="round"/>`);
  p.push(btn('menu', 14), `<path d="M120 295h12M120 300h12M120 305h12" stroke="${ink('menu')}" stroke-width="2" stroke-linecap="round"/>`);
  // 巻戻し・再生・早送り
  for (const [x, d] of [[54, 'M58 345l-6 5 6 5zM51 345l-6 5 6 5z'], [90, 'M86 344v12l9-6z'], [126, 'M122 345l6 5-6 5zM129 345l6 5-6 5z']]) {
    p.push(`<circle cx="${x}" cy="350" r="14" fill="${x === 90 ? fill('play') : '#3a3f47'}"/><path d="${d}" fill="${x === 90 ? ink('play') : '#e5e7eb'}"/>`);
  }
  // 音量・ミュート
  p.push(`<rect x="76" y="388" width="28" height="74" rx="14" fill="${fill('vol')}"${on('vol') ? ' stroke="#fff" stroke-width="2"' : ''}/><path d="M84 405h12M90 399v12M84 446h12" stroke="${ink('vol')}" stroke-width="2.2" stroke-linecap="round"/>`);
  p.push(btn('mute', 13), `<path d="M120 421h4l5-4v16l-5-4h-4z" fill="${ink('mute')}"/>`);
  // 引き出し線と説明
  for (const [k, label] of Object.entries(marks)) {
    const key = REMOTE_KEYS[k];
    if (!key) throw new Error(`unknown remote key: ${k}`);
    p.push(`<path d="M${key.x} ${key.y}L176 ${key.ly}H200" fill="none" stroke="#f59e0b" stroke-width="2"/><circle cx="${key.x}" cy="${key.y}" r="3" fill="#fff"/>`);
    p.push(`<text x="206" y="${key.ly + 6}" font-size="22" font-weight="700" fill="#1f2328">${escapeHtml(label)}</text>`);
  }
  return `<svg class="remote-svg" viewBox="0 0 470 560" role="img" xmlns="http://www.w3.org/2000/svg">${p.join('')}</svg>`;
}

// ---- 実機の写真 --------------------------------------------------------------------------
// <photo src="f01.jpg">説明</photo> は、manual/img/f01.jpg があれば図として入れ、無ければ省く
// (ビルドの最後に、足りない写真を一覧で出す)。
// ---- 番号付きの赤枠を重ねたスクリーンショット --------------------------------------------
// <shot src="e03"></shot> を、img/e03.jpg の上に shots.json の赤枠と番号を重ねた SVG にする。
// shots.json と画像は、ローカルのテスト環境に対して撮影スクリプトを動かして作る。
const SHOTS = existsSync(join(ROOT, 'shots.json')) ? JSON.parse(readFileSync(join(ROOT, 'shots.json'), 'utf8')) : {};
function shotSvg(name) {
  const d = SHOTS[name];
  if (!d) throw new Error(`shots.json has no ${name}`);
  const { w, h } = d;
  const k = Math.max(w, 640) / 720; // 縮小して載るので、枠と番号は画像の幅に合わせて太く・大きくする
  const r = 15 * k;
  const p = [`<image href="img/${name}.jpg" width="${w}" height="${h}"/>`];
  for (const m of d.marks) {
    const g = 4 * k;
    p.push(`<rect x="${m.x - g}" y="${m.y - g}" width="${m.w + g * 2}" height="${m.h + g * 2}" rx="${6 * k}" fill="none" stroke="#e11d48" stroke-width="${3.2 * k}"/>`);
  }
  for (const m of d.marks) {
    const g = 4 * k;
    const cx = Math.min(Math.max(m.x - g, r + 2), w - r - 2);
    const cy = Math.min(Math.max(m.y - g, r + 2), h - r - 2);
    p.push(`<circle cx="${cx}" cy="${cy}" r="${r}" fill="#e11d48" stroke="#fff" stroke-width="${2.4 * k}"/><text x="${cx}" y="${cy}" dy="0.36em" text-anchor="middle" font-size="${18 * k}" font-weight="700" fill="#fff">${m.n}</text>`);
  }
  // 小さい切り抜きは引き伸ばさない (画像は 2 倍の解像度なので、CSS では w × 0.9 px まで)
  return `<svg class="shot-svg" viewBox="0 0 ${w} ${h}" style="--mw:${Math.round(w * 0.9)}px;--ar:${(w / h).toFixed(4)}" role="img" xmlns="http://www.w3.org/2000/svg">${p.join('')}</svg>`;
}

const missingPhotos = new Set();
const expandPhotos = (html) =>
  html.replace(/<photo src="([^"]+)"( class="[^"]*")?>([\s\S]*?)<\/photo>/g, (_, file, cls, cap) => {
    if (!existsSync(join(ROOT, 'img', file))) {
      missingPhotos.add(`${file}  ${stripTags(cap)}`);
      return '';
    }
    return `<figure${cls ?? ''}><img src="img/${file}" alt=""><figcaption>${cap}</figcaption></figure>`;
  });

const escapeHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const stripTags = (s) => s.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
const norm = (s) => s.replace(/\s+/g, '');

// 版ごとの出し分けと、番号・目次の組み立て。目次の各項目は後でページ番号を入れる。
function assemble(src, variant) {
  let html = src;
  if (variant.body) {
    const body = readFileSync(join(ROOT, 'src', variant.body), 'utf8').replace(/^<!--[\s\S]*?-->\s*/, '');
    html = html.replace(/<!--BODY-->[\s\S]*<!--\/BODY-->/, () => body);
  }
  // 外側の区切りから消す (中にある別の tag ごと消えるように)。同じ tag の入れ子は書かない
  for (const tag of TAGS) {
    if (!variant.tags.includes(tag)) html = html.replace(new RegExp(`<!--${tag}-->[\\s\\S]*?<!--/${tag}-->`, 'g'), '');
  }
  html = html.replace(new RegExp(`<!--/?(${TAGS.join('|')})-->`, 'g'), '');
  html = expandPhotos(html)
    .replace(/<remote keys="([^"]*)"><\/remote>/g, (_, spec) => remoteSvg(spec))
    .replace(/<shot src="([a-z]\d{2})"><\/shot>/g, (_, name) => shotSvg(name));

  const toc = []; // { id, num, title, kicker?, sections: [{ id, num, title }] }
  let chapterNo = 0;
  html = html.replace(/<section class="chapter[^"]*" id="([^"]+)">([\s\S]*?)<\/section>/g, (whole, id, body) => {
    chapterNo += 1;
    const n = chapterNo;
    const title = stripTags(body.match(/<h1>([\s\S]*?)<\/h1>/)[1]);
    const kicker = stripTags(body.match(/<div class="kicker">([\s\S]*?)<\/div>/)[1]);
    const chapter = { id, num: String(n), title, kicker, sections: [] };
    toc.push(chapter);
    let secNo = 0;
    let figNo = 0;
    let out = body
      .replace('<div class="num"></div>', `<div class="num">${n}</div>`)
      .replace(/<div class="kicker">([\s\S]*?)<\/div>/, `<div class="kicker">CHAPTER ${n} · $1</div>`)
      .replace(/<h2 id="([^"]+)">([\s\S]*?)<\/h2>/g, (_, sid, inner) => {
        secNo += 1;
        const num = `${n}.${secNo}`;
        chapter.sections.push({ id: sid, num, title: stripTags(inner) });
        return `<h2 id="${sid}"><span class="n">${num}</span>${inner}</h2>`;
      })
      .replace(/<figure([^>]*)>(<svg class="(?:remote|shot)-svg"[\s\S]*?<\/svg>)\s*<figcaption>|<figure([^>]*)><img src="([^"]+)" alt="">\s*<figcaption>([\s\S]*?)<\/figcaption><\/figure>/g, (whole, sAttrs, svg, attrs, src, cap) => {
        figNo += 1;
        const label = `図 ${n}-${figNo}`;
        if (svg) return `<figure${sAttrs}>${svg}<figcaption><span class="fn">${label}</span>`;
        const alt = escapeHtml(`${label} ${stripTags(cap)}`);
        return `<figure${attrs}><a class="zoom" href="${src}" target="_blank" rel="noopener"><img src="${src}" alt="${alt}" loading="lazy"></a><figcaption><span class="fn">${label}</span>${cap}</figcaption></figure>`;
      });
    return whole.replace(body, () => out);
  });

  const tocHtml = [
    '<nav class="toc"><h2>目次</h2><ol>',
    ...toc.map((c) =>
      [
        `<li class="tch ${chapterClass(html, c.id)}"><a href="#${c.id}"><span class="n">${c.num}</span><span class="t">${escapeHtml(c.title)}</span><span class="dots"></span><span class="pg" data-pg="${c.id}"></span></a>`,
        c.sections.length
          ? `<ol>${c.sections
              .map(
                (s) =>
                  `<li class="tsec"><a href="#${s.id}"><span class="n">${s.num}</span><span class="t">${escapeHtml(s.title)}</span><span class="dots"></span><span class="pg" data-pg="${s.id}"></span></a></li>`,
              )
              .join('')}</ol>`
          : '',
        '</li>',
      ].join(''),
    ),
    '</ol></nav>',
  ].join('');
  html = html.split('<!--TOC-->').join(tocHtml);
  return { html, toc };
}

function chapterClass(html, id) {
  const m = html.match(new RegExp(`<section class="chapter ([^"]+)" id="${id}">`));
  return m ? m[1] : '';
}

function printPdf(html, outPdf) {
  // img/ を相対で読めるよう manual/ 直下に置いて印刷する
  const tmp = join(ROOT, `.render-${process.pid}.html`);
  writeFileSync(tmp, html);
  try {
    execFileSync(
      CHROME,
      [
        '--headless=new',
        '--disable-gpu',
        '--no-pdf-header-footer',
        '--run-all-compositor-stages-before-draw',
        '--virtual-time-budget=15000',
        `--print-to-pdf=${outPdf}`,
        `file://${tmp}`,
      ],
      { stdio: ['ignore', 'ignore', 'pipe'] },
    );
  } finally {
    rmSync(tmp, { force: true });
  }
}

function pageTexts(pdf) {
  const text = execFileSync('pdftotext', ['-layout', pdf, '-'], { maxBuffer: 64 << 20 }).toString();
  return text.split('\f').map(norm);
}

// 目次の項目が何ページ目にあるかを、印刷した PDF の文字から引く。
// 章は扉の「CHAPTER n · KICKER」、節は「n.m見出し」で探し、文書の順に前へ進める。
function locate(pdf, toc) {
  const pages = pageTexts(pdf);
  const found = {};
  let from = 0;
  for (const c of toc) {
    const key = norm(`CHAPTER ${c.num} · ${c.kicker}`);
    const p = pages.findIndex((t, i) => i >= from && t.includes(key));
    if (p < 0) throw new Error(`chapter not found in PDF: ${c.title}`);
    found[c.id] = p + 1;
    from = p;
    for (const s of c.sections) {
      const k = norm(`${s.num}${s.title}`);
      const q = pages.findIndex((t, i) => i >= from && t.includes(k));
      if (q < 0) throw new Error(`section not found in PDF: ${s.num} ${s.title}`);
      found[s.id] = q + 1;
      from = q;
    }
  }
  return found;
}

const fillPages = (html, found) =>
  html.replace(/<span class="pg" data-pg="([^"]+)"><\/span>/g, (_, id) => `<span class="pg" data-pg="${id}">${found[id] ?? ''}</span>`);

// Web 版: 画像と PDF を /manual/ 以下から読む
const forWeb = (html, pdfName) =>
  html
    .replace(/(src|href)="img\//g, '$1="/manual/img/')
    .replace(/href="manual\.pdf"/g, `href="/manual/${pdfName}"`);

function main() {
  if (!existsSync(CHROME)) throw new Error(`Chrome not found: ${CHROME} (set CHROME)`);
  mkdirSync(DIST, { recursive: true });
  const src = readFileSync(join(ROOT, 'src', 'manual.html'), 'utf8');

  const images = {};
  for (const v of VARIANTS) {
    const { html, toc } = assemble(src, v);
    const pdf = join(DIST, v.pdf);
    printPdf(html, pdf);
    let found = locate(pdf, toc);
    // ページ番号を入れて刷り直す。目次の長さは変わらないはずだが、ずれたら合うまで繰り返す
    let final = html;
    for (let i = 0; i < 3; i++) {
      final = fillPages(html, found);
      printPdf(final, pdf);
      const again = locate(pdf, toc);
      if (JSON.stringify(again) === JSON.stringify(found)) break;
      found = again;
    }
    writeFileSync(join(DIST, v.html), forWeb(final, v.pdf));
    // /manual が版ごとに渡してよい画像の一覧
    images[v.key] = [...new Set([...final.matchAll(/(?:src|href)="img\/([^"]+)"/g)].map((m) => m[1]))].sort();
    const pagesCount = pageTexts(pdf).filter((t) => t.length > 0).length;
    console.log(`${v.key}: ${v.html}, ${v.pdf} (${pagesCount} pages, ${toc.length} chapters)`);
  }
  writeFileSync(join(DIST, 'images.json'), `${JSON.stringify(images, null, 2)}\n`);
  if (missingPhotos.size) {
    console.log(`\n実機の写真が無いので省いた図 (manual/img/ に置くと入る):\n  ${[...missingPhotos].join('\n  ')}`);
  }
}

main();
