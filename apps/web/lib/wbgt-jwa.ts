// 日本気象協会「東京暑さマップ」(micos-sc.jwa.or.jp/tokyo-wbgt) 連携。
//
// 環境省の全国 794 地点は東京都だと 13 地点 (23区内は練馬×2/文京区白山/江戸川臨海の
// 4 地点) しかなく、区ごとの体感差を表現できない。東京暑さマップは 62 区市町村 ×
// 庁舎位置の毎時値を出しているので、東京都の端末だけこちらに切り替えられるようにする。
//
// エンドポイント (認証不要・静的ファイル配信):
//   idx : /tokyo-wbgt/data/114313/hourly/hourly.idx
//         → 最新プロダクトのタイムスタンプ (UTC 14 桁) が 1 行だけ入っている
//   本体: /tokyo-wbgt/data/114313/hourly/Hourly-000001-1301-{t}.xml
//         → <point code="131016"><forecast time="..."><wbgt>28.6</wbgt> の繰り返し
//
// ⚠ ライセンス: これは公開 API として提供されているものではなく、画面描画用の
//   エンドポイントである。WBGT 近似値の算出には JWA 独自データ (SOLASAT9-Now の
//   全天日射量、JWA 統合気象予測) が入っており、気象庁オープンデータではない。
//   商用配信に使う前に日本気象協会 (および発注元の東京都環境局) の許諾が必要。
//   そのため取り込みは既定で無効で、lib/wbgt-source.ts のスイッチを ON にした
//   ときだけ実際にアクセスする。

import { z } from 'zod';

const BASE = 'https://micos-sc.jwa.or.jp/tokyo-wbgt';
const IDX_URL = `${BASE}/data/114313/hourly/hourly.idx`;
const HOURLY_URL = (t: string) => `${BASE}/data/114313/hourly/Hourly-000001-1301-${t}.xml`;

// 東京暑さマップ側の地点コードは 6 桁の全国地方公共団体コード。
// 環境省の地点番号は 5 桁なので WbgtSpot / WbgtSample の wbgtNo 空間で衝突しない。
// ここを崩すと別ソースの行を踏むので、取り込み時に必ず検査する。
export const JWA_CODE_MIN = 100000;
export const JWA_CODE_MAX = 999999;

// 東京都の環境省 pref_cd。JWA 由来の行にも同じ値を入れて、
// 「都道府県内最大値」モードのクエリを両ソースで共通化する。
export const TOKYO_PREF_CD = 44;

export type JwaMunicipality = {
  code: number;
  name: string;
  cityHall: string;
  subregion: '東京23区' | '多摩' | '島しょ';
  lat: number;
  lng: number;
};

// 62 区市町村マスタ。東京暑さマップの表形式ページが持っている静的な一覧
// (団体コード・名称・庁舎名・庁舎位置) をそのまま写したもの。
// 市区町村の再編でもない限り変わらないので、取得せずコードに置く。
export const JWA_TOKYO_MUNICIPALITIES: JwaMunicipality[] = [
  { code: 131016, name: "千代田区", cityHall: "千代田区役所", subregion: "東京23区", lat: 35.685326, lng: 139.752102 },
  { code: 131024, name: "中央区", cityHall: "中央区役所", subregion: "東京23区", lat: 35.665246, lng: 139.769268 },
  { code: 131032, name: "港区", cityHall: "港区役所", subregion: "東京23区", lat: 35.650183, lng: 139.738369 },
  { code: 131041, name: "新宿区", cityHall: "新宿区役所", subregion: "東京23区", lat: 35.693971, lng: 139.710217 },
  { code: 131059, name: "文京区", cityHall: "文京区役所", subregion: "東京23区", lat: 35.714601, lng: 139.744549 },
  { code: 131067, name: "台東区", cityHall: "台東区役所", subregion: "東京23区", lat: 35.717389, lng: 139.785061 },
  { code: 131075, name: "墨田区", cityHall: "墨田区役所", subregion: "東京23区", lat: 35.714044, lng: 139.815273 },
  { code: 131083, name: "江東区", cityHall: "江東区役所", subregion: "東京23区", lat: 35.667477, lng: 139.815273 },
  { code: 131091, name: "品川区", cityHall: "品川区役所", subregion: "東京23区", lat: 35.604137, lng: 139.723263 },
  { code: 131105, name: "目黒区", cityHall: "目黒区役所", subregion: "東京23区", lat: 35.623675, lng: 139.686527 },
  { code: 131113, name: "大田区", cityHall: "大田区役所", subregion: "東京23区", lat: 35.556949, lng: 139.718456 },
  { code: 131121, name: "世田谷区", cityHall: "世田谷区役所", subregion: "東京23区", lat: 35.634, lng: 139.637432 },
  { code: 131130, name: "渋谷区", cityHall: "渋谷区役所", subregion: "東京23区", lat: 35.666362, lng: 139.692364 },
  { code: 131148, name: "中野区", cityHall: "中野区役所", subregion: "東京23区", lat: 35.706517, lng: 139.660778 },
  { code: 131156, name: "杉並区", cityHall: "杉並区役所", subregion: "東京23区", lat: 35.694249, lng: 139.627132 },
  { code: 131164, name: "豊島区", cityHall: "豊島区役所", subregion: "東京23区", lat: 35.72798, lng: 139.711246 },
  { code: 131172, name: "北区", cityHall: "北区役所", subregion: "東京23区", lat: 35.766711, lng: 139.729786 },
  { code: 131181, name: "荒川区", cityHall: "荒川区役所", subregion: "東京23区", lat: 35.750552, lng: 139.781284 },
  { code: 131199, name: "板橋区", cityHall: "板橋区役所", subregion: "東京23区", lat: 35.76699, lng: 139.676571 },
  { code: 131202, name: "練馬区", cityHall: "練馬区役所", subregion: "東京23区", lat: 35.750552, lng: 139.621639 },
  { code: 131211, name: "足立区", cityHall: "足立区役所", subregion: "東京23区", lat: 35.77284, lng: 139.796734 },
  { code: 131229, name: "葛飾区", cityHall: "葛飾区役所", subregion: "東京23区", lat: 35.754732, lng: 139.855099 },
  { code: 131237, name: "江戸川区", cityHall: "江戸川区役所", subregion: "東京23区", lat: 35.689788, lng: 139.870205 },
  { code: 132012, name: "八王子市", cityHall: "八王子市役所", subregion: "多摩", lat: 35.657017, lng: 139.298058 },
  { code: 132021, name: "立川市", cityHall: "立川市役所", subregion: "多摩", lat: 35.707074, lng: 139.402256 },
  { code: 132039, name: "武蔵野市", cityHall: "武蔵野市役所", subregion: "多摩", lat: 35.702056, lng: 139.562244 },
  { code: 132047, name: "三鷹市", cityHall: "三鷹市役所", subregion: "多摩", lat: 35.677797, lng: 139.557781 },
  { code: 132055, name: "青梅市", cityHall: "青梅市役所", subregion: "多摩", lat: 35.796931, lng: 139.244499 },
  { code: 132063, name: "府中市", cityHall: "府中市役所", subregion: "多摩", lat: 35.667477, lng: 139.48122 },
  { code: 132071, name: "昭島市", cityHall: "昭島市役所", subregion: "多摩", lat: 35.700383, lng: 139.361401 },
  { code: 132080, name: "調布市", cityHall: "調布市役所", subregion: "多摩", lat: 35.654088, lng: 139.553318 },
  { code: 132098, name: "町田市", cityHall: "町田市役所", subregion: "多摩", lat: 35.562116, lng: 139.389381 },
  { code: 132101, name: "小金井市", cityHall: "小金井市役所", subregion: "多摩", lat: 35.697316, lng: 139.510059 },
  { code: 132110, name: "小平市", cityHall: "小平市役所", subregion: "多摩", lat: 35.722127, lng: 139.476414 },
  { code: 132128, name: "日野市", cityHall: "日野市役所", subregion: "多摩", lat: 35.66162, lng: 139.39642 },
  { code: 132136, name: "東村山市", cityHall: "東村山市役所", subregion: "多摩", lat: 35.756682, lng: 139.467487 },
  { code: 132144, name: "国分寺市", cityHall: "国分寺市役所", subregion: "多摩", lat: 35.701777, lng: 139.461651 },
  { code: 132152, name: "国立市", cityHall: "国立市役所", subregion: "多摩", lat: 35.684211, lng: 139.438992 },
  { code: 132187, name: "福生市", cityHall: "福生市役所", subregion: "多摩", lat: 35.73021, lng: 139.336338 },
  { code: 132195, name: "狛江市", cityHall: "狛江市役所", subregion: "多摩", lat: 35.632047, lng: 139.577694 },
  { code: 132209, name: "東大和市", cityHall: "東大和市役所", subregion: "多摩", lat: 35.749717, lng: 139.425945 },
  { code: 132217, name: "清瀬市", cityHall: "清瀬市役所", subregion: "多摩", lat: 35.778411, lng: 139.520359 },
  { code: 132225, name: "東久留米市", cityHall: "東久留米市役所", subregion: "多摩", lat: 35.754453, lng: 139.519672 },
  { code: 132233, name: "武蔵村山市", cityHall: "武蔵村山市", subregion: "多摩", lat: 35.753896, lng: 139.384747 },
  { code: 132241, name: "多摩市", cityHall: "多摩市役所", subregion: "多摩", lat: 35.625628, lng: 139.436245 },
  { code: 132250, name: "稲城市", cityHall: "稲城市役所", subregion: "多摩", lat: 35.622001, lng: 139.493923 },
  { code: 132276, name: "羽村市", cityHall: "羽村市役所", subregion: "多摩", lat: 35.758632, lng: 139.311962 },
  { code: 132284, name: "あきる野市", cityHall: "あきる野市役所", subregion: "多摩", lat: 35.723381, lng: 139.239693 },
  { code: 132292, name: "西東京市", cityHall: "西東京市役所", subregion: "多摩", lat: 35.734948, lng: 139.545078 },
  { code: 133035, name: "瑞穂町", cityHall: "瑞穂町役場", subregion: "多摩", lat: 35.770333, lng: 139.348698 },
  { code: 133051, name: "日の出町", cityHall: "日の出町役場", subregion: "多摩", lat: 35.76114, lng: 139.224758 },
  { code: 133078, name: "檜原村", cityHall: "檜原村役場", subregion: "多摩", lat: 35.716692, lng: 139.093437 },
  { code: 133086, name: "奥多摩町", cityHall: "奥多摩町役場", subregion: "多摩", lat: 35.806955, lng: 139.064598 },
  { code: 133612, name: "大島町", cityHall: "大島町役場", subregion: "島しょ", lat: 34.738086, lng: 139.399509 },
  { code: 133621, name: "利島村", cityHall: "利島村役場", subregion: "島しょ", lat: 34.509244, lng: 139.283123 },
  { code: 133639, name: "新島村", cityHall: "新島村役場", subregion: "島しょ", lat: 34.365402, lng: 139.251194 },
  { code: 133647, name: "神津島村", cityHall: "神津島村役場", subregion: "島しょ", lat: 34.213648, lng: 139.154377 },
  { code: 133817, name: "三宅村", cityHall: "三宅村役場", subregion: "島しょ", lat: 34.079536, lng: 139.518299 },
  { code: 133825, name: "御蔵島村", cityHall: "御蔵島村役場", subregion: "島しょ", lat: 33.877969, lng: 139.6031 },
  { code: 134015, name: "八丈町", cityHall: "八丈町役場", subregion: "島しょ", lat: 33.099739, lng: 139.798107 },
  { code: 134023, name: "青ヶ島村", cityHall: "青ヶ島村役場", subregion: "島しょ", lat: 32.45459, lng: 139.768581 },
  { code: 134210, name: "小笠原村", cityHall: "小笠原村役場", subregion: "島しょ", lat: 26.871856, lng: 142.178192 },
];

const BY_CODE = new Map(JWA_TOKYO_MUNICIPALITIES.map((m) => [m.code, m]));

export function jwaMunicipality(code: number): JwaMunicipality | undefined {
  return BY_CODE.get(code);
}

// ── 取得 ────────────────────────────────────────────────────

const FETCH_INIT: RequestInit = { cache: 'no-store' };

// idx は「最新プロダクトのタイムスタンプ」1 行だけ。過去分のファイルは残らないので、
// 取り逃した時刻は後から埋められない (cron が落ちた分は欠測になる)。
export async function fetchJwaLatestTimestamp(): Promise<string> {
  const res = await fetch(IDX_URL, FETCH_INIT);
  if (!res.ok) throw new Error(`JWA idx HTTP ${res.status}`);
  const line = (await res.text()).split(/\r?\n/).map((s) => s.trim()).find(Boolean);
  if (!line || !/^\d{14}$/.test(line)) throw new Error(`JWA idx の形式が不正: ${line ?? '(空)'}`);
  return line;
}

export type JwaHourlySample = {
  code: number;
  measuredAt: Date;
  wbgtC: number;
};

// XML は機械生成で構造が一定なので、依存を増やさず正規表現で読む。
// <point code="131016"> ... <forecast time="2026-08-20T08:00+0900"><wbgt>28.6</wbgt></forecast> ...
const POINT_RE = /<point\s+code="(\d+)"\s*>([\s\S]*?)<\/point>/g;
const FORECAST_RE = /<forecast\s+time="([^"]+)"\s*>\s*<wbgt>\s*([-\d.]+)\s*<\/wbgt>\s*<\/forecast>/g;

// 各 point の「先頭の forecast」= プロダクト初期時刻の値だけを返す。
// 提供元の資料によると毎時値は「実況〜48 時間先」で、先頭 1 件のみが実況値。
// 予測値まで配信すると気象業務法上の予報業務の話になるので、意図的に捨てている。
export function parseJwaHourlyXml(xml: string): JwaHourlySample[] {
  const out: JwaHourlySample[] = [];
  POINT_RE.lastIndex = 0;
  let pm: RegExpExecArray | null;
  while ((pm = POINT_RE.exec(xml)) !== null) {
    const code = parseInt(pm[1]!, 10);
    if (!Number.isFinite(code)) continue;
    FORECAST_RE.lastIndex = 0;
    const fm = FORECAST_RE.exec(pm[2]!);
    if (!fm) continue;
    const measuredAt = new Date(fm[1]!);
    const wbgtC = parseFloat(fm[2]!);
    if (Number.isNaN(measuredAt.getTime()) || !Number.isFinite(wbgtC)) continue;
    out.push({ code, measuredAt, wbgtC });
  }
  return out;
}

const ProdTimeSchema = z.string().regex(/^\d{14}$/);

export type JwaFetchResult = {
  timestamp: string;
  samples: JwaHourlySample[];
  /** マスタに無い地点コードが来た件数 (市区町村再編の検知用) */
  unknownCodes: number[];
};

// 最新の毎時 XML を取得して、マスタに載っている 62 地点の実況値だけ返す。
export async function fetchJwaTokyoHourly(): Promise<JwaFetchResult> {
  const timestamp = ProdTimeSchema.parse(await fetchJwaLatestTimestamp());
  const res = await fetch(HOURLY_URL(timestamp), FETCH_INIT);
  if (!res.ok) throw new Error(`JWA hourly HTTP ${res.status}`);
  const parsed = parseJwaHourlyXml(await res.text());
  if (parsed.length === 0) throw new Error('JWA hourly XML から 1 件も読み取れなかった');

  const unknownCodes: number[] = [];
  const samples: JwaHourlySample[] = [];
  for (const s of parsed) {
    if (s.code < JWA_CODE_MIN || s.code > JWA_CODE_MAX) {
      // 5 桁以下のコードが来ると環境省の地点番号と衝突しうる。取り込まない。
      unknownCodes.push(s.code);
      continue;
    }
    if (!BY_CODE.has(s.code)) {
      unknownCodes.push(s.code);
      continue;
    }
    samples.push(s);
  }
  return { timestamp, samples, unknownCodes };
}
