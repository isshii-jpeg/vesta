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
  { key: 'store', tags: ['staff', 'store'], html: 'store.html', pdf: 'manual-store.pdf' },
];

const escapeHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const stripTags = (s) => s.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
const norm = (s) => s.replace(/\s+/g, '');

// 版ごとの出し分けと、番号・目次の組み立て。目次の各項目は後でページ番号を入れる。
function assemble(src, variant) {
  let html = src;
  // 外側の区切りから消す (中にある別の tag ごと消えるように)。同じ tag の入れ子は書かない
  for (const tag of TAGS) {
    if (!variant.tags.includes(tag)) html = html.replace(new RegExp(`<!--${tag}-->[\\s\\S]*?<!--/${tag}-->`, 'g'), '');
  }
  html = html.replace(new RegExp(`<!--/?(${TAGS.join('|')})-->`, 'g'), '');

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
      .replace(/<figure([^>]*)><img src="([^"]+)" alt="">\s*<figcaption>([\s\S]*?)<\/figcaption><\/figure>/g, (_, attrs, src, cap) => {
        figNo += 1;
        const label = `図 ${n}-${figNo}`;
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
    const pagesCount = pageTexts(pdf).filter((t) => t.length > 0).length;
    console.log(`${v.key}: ${v.html}, ${v.pdf} (${pagesCount} pages, ${toc.length} chapters)`);
  }
}

main();
