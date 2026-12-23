// WBGT (暑さ指数) の共通ロジック + 環境省 熱中症予防情報サイト連携。
//
// 取得元は 2 つある (lib/wbgt-source.ts のスイッチで切り替える):
//   MOE       … 環境省 熱中症予防情報サイト。全国 794 地点。既定。
//   JWA_TOKYO … 日本気象協会「東京暑さマップ」。東京都 62 区市町村。lib/wbgt-jwa.ts
//
// 以下は MOE 側の実装。
//
// API:
//   - 仕様書: https://www.wbgt.env.go.jp/man15NH/wbgt_data_api_service_manual.pdf
//   - 実況推定値: GET https://www.wbgt.env.go.jp/api/v1/getSurveyData
//   - data_type=0 (実況推定値)、location_type=3 (全地点) で全 794 件の最新値を一括取得可能
//
// 認証不要、商用利用可 (画面に「データ提供: 環境省 熱中症予防情報サイト」のクレジット表示で対応)。
//
// 都道府県 → 環境省 pref_cd マッピング:
//   北海道は 14 のサブ気象台 (宗谷/上川/留萌/石狩/空知/後志/根室/釧路/十勝/胆振/日高/渡島/檜山/オホーツク) に分かれているため複数 code を持つ。
//   沖縄は 9194 (本島・離島) のみ実データ取得可。
//   それ以外の 45 県は 1 prefecture = 1 pref_cd。

import { z } from 'zod';

export const PREFECTURES = [
  '北海道', '青森県', '岩手県', '宮城県', '秋田県', '山形県', '福島県',
  '茨城県', '栃木県', '群馬県', '埼玉県', '千葉県', '東京都', '神奈川県',
  '新潟県', '富山県', '石川県', '福井県', '山梨県', '長野県',
  '岐阜県', '静岡県', '愛知県', '三重県',
  '滋賀県', '京都府', '大阪府', '兵庫県', '奈良県', '和歌山県',
  '鳥取県', '島根県', '岡山県', '広島県', '山口県',
  '徳島県', '香川県', '愛媛県', '高知県',
  '福岡県', '佐賀県', '長崎県', '熊本県', '大分県', '宮崎県', '鹿児島県',
  '沖縄県',
] as const;
export type Prefecture = (typeof PREFECTURES)[number];

// 環境省 pref_cd → 47 都道府県名 (北海道 14 office をすべて "北海道" にまとめる)
export const PREF_CD_TO_PREFECTURE: Record<number, Prefecture> = {
  // 北海道 14 office
  11: '北海道', 12: '北海道', 13: '北海道', 14: '北海道', 15: '北海道', 16: '北海道', 17: '北海道',
  18: '北海道', 19: '北海道', 20: '北海道', 21: '北海道', 22: '北海道', 23: '北海道', 24: '北海道',
  // 東北
  31: '青森県', 32: '秋田県', 33: '岩手県', 34: '宮城県', 35: '山形県', 36: '福島県',
  // 関東
  40: '茨城県', 41: '栃木県', 42: '群馬県', 43: '埼玉県', 44: '東京都', 45: '千葉県', 46: '神奈川県',
  // 甲信
  48: '長野県', 49: '山梨県',
  // 東海
  50: '静岡県', 51: '愛知県', 52: '岐阜県', 53: '三重県',
  // 北陸
  54: '新潟県', 55: '富山県', 56: '石川県', 57: '福井県',
  // 近畿
  60: '滋賀県', 61: '京都府', 62: '大阪府', 63: '兵庫県', 64: '奈良県', 65: '和歌山県',
  // 中国
  66: '岡山県', 67: '広島県', 68: '島根県', 69: '鳥取県',
  // 四国
  71: '徳島県', 72: '香川県', 73: '愛媛県', 74: '高知県',
  // 中国 (山口) + 九州
  81: '山口県', 82: '福岡県', 83: '大分県', 84: '長崎県', 85: '佐賀県', 86: '熊本県', 87: '宮崎県', 88: '鹿児島県',
  // 沖縄 (4桁)
  9194: '沖縄県',
};

// 都道府県 → 環境省 pref_cds (複数)
export const PREFECTURE_TO_PREF_CDS: Record<Prefecture, number[]> = {
  '北海道': [11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24],
  '青森県': [31], '秋田県': [32], '岩手県': [33], '宮城県': [34], '山形県': [35], '福島県': [36],
  '茨城県': [40], '栃木県': [41], '群馬県': [42], '埼玉県': [43], '東京都': [44], '千葉県': [45], '神奈川県': [46],
  '長野県': [48], '山梨県': [49],
  '静岡県': [50], '愛知県': [51], '岐阜県': [52], '三重県': [53],
  '新潟県': [54], '富山県': [55], '石川県': [56], '福井県': [57],
  '滋賀県': [60], '京都府': [61], '大阪府': [62], '兵庫県': [63], '奈良県': [64], '和歌山県': [65],
  '岡山県': [66], '広島県': [67], '島根県': [68], '鳥取県': [69],
  '徳島県': [71], '香川県': [72], '愛媛県': [73], '高知県': [74],
  '山口県': [81], '福岡県': [82], '大分県': [83], '長崎県': [84], '佐賀県': [85], '熊本県': [86], '宮崎県': [87], '鹿児島県': [88],
  '沖縄県': [9194],
};

// ── 取得元 (source) ────────────────────────────────────────
//
// Prisma の WbgtSource enum と同じ値。クライアントコンポーネントからも参照するので
// @prisma/client を引き込まずに済むよう、ここでは素の union で定義している。

export type WbgtSourceId = 'MOE' | 'JWA_TOKYO';

export type WbgtSourceMeta = {
  id: WbgtSourceId;
  label: string;
  provider: string;
  /** バッジに焼く出典表記。表示 ON のとき必ずこの文言を出す */
  credit: string;
  /** カバー範囲の説明 (管理画面用) */
  coverage: string;
  siteUrl: string;
};

export const WBGT_SOURCE_META: Record<WbgtSourceId, WbgtSourceMeta> = {
  MOE: {
    id: 'MOE',
    label: '環境省 熱中症予防情報サイト',
    provider: '環境省',
    credit: 'データ提供: 環境省 熱中症予防情報サイト',
    coverage: '全国 47 都道府県 / 794 観測地点 (東京都は 13 地点)',
    siteUrl: 'https://www.wbgt.env.go.jp/',
  },
  JWA_TOKYO: {
    id: 'JWA_TOKYO',
    label: '東京暑さマップ (日本気象協会)',
    provider: '日本気象協会',
    credit: 'データ提供: 東京暑さマップ (日本気象協会)',
    coverage: '東京都のみ / 62 区市町村 (庁舎位置)',
    siteUrl: 'https://micos-sc.jwa.or.jp/tokyo-wbgt/',
  },
};

// JWA_TOKYO に切り替えられる唯一の都道府県。他県は常に MOE。
export const JWA_TOKYO_PREFECTURE: Prefecture = '東京都';

// WBGT 警戒レベル (°C → level 1-5)。環境省「日常生活に関する指針」準拠。
//
// 注: 東京暑さマップの凡例は 33 (極めて危険) / 35 (災害級の危険) を足した 7 段階だが、
// 端末に流す level は PlayerConfig の契約で 1-5 に固定されている。段階を増やすと
// 既存端末が解釈できないため、どちらの取得元でもこの 5 段階に丸める。
//   1: ほぼ安全 (<21)
//   2: 注意 (21-25)
//   3: 警戒 (25-28)
//   4: 厳重警戒 (28-31)
//   5: 危険 (>=31)
export type WbgtLevel = 1 | 2 | 3 | 4 | 5;

export function levelFromC(wbgtC: number): WbgtLevel {
  if (wbgtC >= 31) return 5;
  if (wbgtC >= 28) return 4;
  if (wbgtC >= 25) return 3;
  if (wbgtC >= 21) return 2;
  return 1;
}

export const LEVEL_LABEL: Record<WbgtLevel, string> = {
  1: 'ほぼ安全',
  2: '注意',
  3: '警戒',
  4: '厳重警戒',
  5: '危険',
};

// 環境省サイトの警戒レベル配色を踏襲
export const LEVEL_BG: Record<WbgtLevel, string> = {
  1: '#0091BB',
  2: '#00A1E9',
  3: '#FFE100',
  4: '#FF8C00',
  5: '#E60012',
};
export const LEVEL_FG: Record<WbgtLevel, string> = {
  1: '#FFFFFF',
  2: '#FFFFFF',
  3: '#222222',
  4: '#FFFFFF',
  5: '#FFFFFF',
};

// 表示タイミング (mode):
//   ALWAYS       … 常時オーバーレイ表示
//   BETWEEN_ADS  … 広告 (playlist item) の切替時のみ N 秒表示
//   INTERVAL     … M 分ごとに N 秒だけ表示
//   ALERT_ONLY   … 警戒レベル >= threshold の時だけ常時表示
export const WbgtModeSchema = z.enum(['ALWAYS', 'BETWEEN_ADS', 'INTERVAL', 'ALERT_ONLY']);
export type WbgtMode = z.infer<typeof WbgtModeSchema>;

// 端末ごとの表示設定 (Player.wbgtConfigJson)
export const WbgtConfigSchema = z.object({
  enabled: z.boolean().default(false),
  prefecture: z.enum(PREFECTURES).optional(),
  // 観測点コード。指定があれば、その地点の値を使う。
  // null/undefined なら都道府県内全観測点の最大値 (安全側) を使う。
  //
  // 取得元ごとにコード体系が違う (環境省=5桁の地点番号 / 東京暑さマップ=6桁の団体コード)
  // ため、スロットを分けて両方保持する。切替時に相手側の選択を壊さないので、
  // 行ったり来たりしても元の観測点に戻る。
  spotCode: z.number().int().nullable().optional(),
  // 東京暑さマップを使うときの区市町村コード。東京都以外では使わない。
  spotCodeJwa: z.number().int().nullable().optional(),
  position: z.enum(['TOP_RIGHT', 'BOTTOM_RIGHT', 'TOP_LEFT', 'BOTTOM_LEFT']).default('TOP_RIGHT'),
  // 元: S/M/L のプリセット (XL を追加)。後付けの sizeScale が優先される。
  size: z.enum(['S', 'M', 'L', 'XL']).default('M'),
  // 細かいサイズ調整用の倍率 (0.5〜3.0、step 0.1)。1.0 = size のプリセット通り。
  sizeScale: z.number().min(0.5).max(3).default(1),
  // バッジ内に表示する要素の ON/OFF
  showSpotName: z.boolean().default(true),
  showLevelLabel: z.boolean().default(true),
  // 環境省データのクレジット表示 (出典明記推奨なので default true、必要ならオフ可)
  showCredit: z.boolean().default(true),
  mode: WbgtModeSchema.default('ALWAYS'),
  // BETWEEN_ADS: 広告切替後に何秒間表示するか (デフォルト 5 秒)
  betweenAdsSec: z.number().int().min(1).max(60).default(5),
  // INTERVAL: M 分ごとに表示
  intervalMinutes: z.number().int().min(1).max(180).default(10),
  // INTERVAL: 表示しっぱなしの秒数
  intervalShowSec: z.number().int().min(1).max(300).default(30),
  // ALERT_ONLY: この警戒レベル以上で表示 (3=警戒, 4=厳重警戒, 5=危険)
  alertThreshold: z.number().int().min(1).max(5).default(3),
});
export type WbgtConfig = z.infer<typeof WbgtConfigSchema>;

// size プリセットの倍率 (sizeScale=1.0 のときの基準値)
export const SIZE_PRESET_SCALE: Record<WbgtConfig['size'], number> = {
  S: 0.75,
  M: 1,
  L: 1.5,
  XL: 2.25,
};

// 最終的な scale (vmin 倍率) を計算: プリセット * 追加倍率
export function resolveScale(cfg: { size: WbgtConfig['size']; sizeScale?: number }): number {
  return SIZE_PRESET_SCALE[cfg.size] * (cfg.sizeScale ?? 1);
}

// いま有効な取得元に対応する観測点コードを返す。null なら都道府県内最大値モード。
export function activeSpotCode(cfg: WbgtConfig, source: WbgtSourceId): number | null {
  return (source === 'JWA_TOKYO' ? cfg.spotCodeJwa : cfg.spotCode) ?? null;
}

export function parseWbgtConfig(raw: unknown): WbgtConfig {
  const r = WbgtConfigSchema.safeParse(raw ?? {});
  if (r.success) return r.data;
  return {
    enabled: false,
    position: 'TOP_RIGHT',
    size: 'M',
    sizeScale: 1,
    showSpotName: true,
    showLevelLabel: true,
    showCredit: true,
    mode: 'ALWAYS',
    betweenAdsSec: 5,
    intervalMinutes: 10,
    intervalShowSec: 30,
    alertThreshold: 3,
  };
}

// /api/player/config が返すブロック
export type WbgtPlayerPayload = {
  enabled: boolean;
  prefecture: Prefecture;
  spotName?: string; // 観測点指定なら観測所名 (UI 表示用)
  source: WbgtSourceId;
  creditText: string;
  wbgtC: number;
  level: WbgtLevel;
  levelLabel: string;
  measuredAt: string; // ISO
  position: WbgtConfig['position'];
  size: WbgtConfig['size'];
  sizeScale: number;
  showSpotName: boolean;
  showLevelLabel: boolean;
  showCredit: boolean;
  mode: WbgtMode;
  betweenAdsSec: number;
  intervalMinutes: number;
  intervalShowSec: number;
  alertThreshold: number;
};

// MOE API レスポンス1行
// 注: wbgt_WO はまだ確定値の出ていない時間帯 (近未来) は null になる。
const SurveyRowSchema = z.object({
  wbgt_no: z.number(),
  wbgt_date: z.string(),
  pref_cd: z.number(),
  wbgt_WO: z.string().nullable(),
});

const SurveyResponseSchema = z.object({
  status: z.string(),
  data: z.array(SurveyRowSchema).optional(),
  count: z.number().optional(),
});

export type WbgtSurveyRow = z.infer<typeof SurveyRowSchema>;

// マスタ CSV の "振興局" を 47 都道府県名に正規化する。
// 北海道の振興局 (宗谷/上川/...) はすべて "北海道" にまとめる。
const SPECIAL_PREFECTURE_SUFFIX: Record<string, Prefecture> = {
  東京: '東京都',
  大阪: '大阪府',
  京都: '京都府',
  沖縄: '沖縄県',
};
const HOKKAIDO_SUBREGIONS = new Set([
  '宗谷', '上川', '留萌', '石狩', '空知', '後志', '根室', '釧路', '十勝',
  '胆振', '日高', '渡島', '檜山', 'オホーツク',
]);
export function subregionToPrefecture(region: string, subregion: string): Prefecture | null {
  const r = region.trim();
  const s = subregion.trim().replace(/ｵﾎｰﾂｸ/, 'オホーツク');
  if (r === '北海道' || HOKKAIDO_SUBREGIONS.has(s)) return '北海道';
  const special = SPECIAL_PREFECTURE_SUFFIX[s];
  if (special) return special;
  const candidate = (s + '県') as Prefecture;
  if ((PREFECTURES as readonly string[]).includes(candidate)) return candidate;
  return null;
}

// マスタ CSV の緯度 "45, 31.2" 形式 (度,分) → 10進緯度
export function dmsToDecimal(deg: number, min: number): number {
  return deg + min / 60;
}

// マスタ CSV をパースする。1 行 = 1 観測点。
// 列: 地方, 振興局, 地点番号, 観測所名, よみがな, ローマ字, 所在地, Lat, Lat_3, Lng, Lng_4, ...
export type ParsedSpot = {
  wbgtNo: number;
  prefectureName: Prefecture;
  regionName: string;
  subregionName: string;
  spotName: string;
  location: string;
  latitude: number | null;
  longitude: number | null;
};

export function parseSpotMasterCsv(text: string): ParsedSpot[] {
  // BOM 除去
  const cleaned = text.replace(/^﻿/, '');
  const lines = cleaned.split(/\r?\n/);
  const out: ParsedSpot[] = [];
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line?.trim()) continue;
    const cells = line.split(',').map((c) => c.trim());
    if (cells.length < 11) continue;
    const region = cells[0]!;
    const subregion = cells[1]!;
    const wbgtNo = parseInt(cells[2]!, 10);
    const spotName = cells[3]!;
    const location = cells[6] ?? '';
    const latDeg = parseFloat(cells[7] ?? '');
    const latMin = parseFloat(cells[8] ?? '');
    const lngDeg = parseFloat(cells[9] ?? '');
    const lngMin = parseFloat(cells[10] ?? '');
    if (!Number.isFinite(wbgtNo)) continue;
    const pref = subregionToPrefecture(region, subregion);
    if (!pref) continue;
    out.push({
      wbgtNo,
      prefectureName: pref,
      regionName: region,
      subregionName: subregion.replace(/ｵﾎｰﾂｸ/, 'オホーツク'),
      spotName,
      location,
      latitude: Number.isFinite(latDeg) && Number.isFinite(latMin) ? dmsToDecimal(latDeg, latMin) : null,
      longitude: Number.isFinite(lngDeg) && Number.isFinite(lngMin) ? dmsToDecimal(lngDeg, lngMin) : null,
    });
  }
  return out;
}

// 環境省 API を叩いて全地点最新値を取得 (cron で使う)。
export async function fetchAllWbgtSamples(
  windowMinutes = 90,
  now: Date = new Date(),
): Promise<WbgtSurveyRow[]> {
  const jst = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  const from = new Date(jst.getTime() - windowMinutes * 60 * 1000);
  const fmt = (d: Date) => {
    const yyyy = d.getUTCFullYear().toString();
    const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(d.getUTCDate()).padStart(2, '0');
    const hh = String(d.getUTCHours()).padStart(2, '0');
    const mi = String(d.getUTCMinutes()).padStart(2, '0');
    const ss = String(d.getUTCSeconds()).padStart(2, '0');
    return `${yyyy}${mm}${dd}${hh}${mi}${ss}`;
  };
  const url = new URL('https://www.wbgt.env.go.jp/api/v1/getSurveyData');
  url.searchParams.set('data_type', '0');
  url.searchParams.set('location_type', '3');
  url.searchParams.set('date_from', fmt(from));
  url.searchParams.set('date_to', fmt(jst));

  const res = await fetch(url.toString(), { cache: 'no-store' });
  if (!res.ok) throw new Error(`MOE API HTTP ${res.status}`);
  const raw = await res.json();
  const parsed = SurveyResponseSchema.safeParse(raw);
  if (!parsed.success) throw new Error('MOE API レスポンス形式が不正');
  if (parsed.data.status !== 'success') throw new Error(`MOE API status=${parsed.data.status}`);
  return parsed.data.data ?? [];
}

// MOE の wbgt_date は "YYYY/MM/DD HH:mm:ss" 形式の **JST** 文字列。
export function parseWbgtDate(s: string): Date {
  const m = s.match(/^(\d{4})\/(\d{2})\/(\d{2}) (\d{2}):(\d{2}):(\d{2})$/);
  if (!m) throw new Error(`bad wbgt_date: ${s}`);
  const y = +m[1]!;
  const mo = +m[2]!;
  const d = +m[3]!;
  const h = +m[4]!;
  const mi = +m[5]!;
  const sec = +m[6]!;
  // JST = UTC+9
  return new Date(Date.UTC(y, mo - 1, d, h - 9, mi, sec));
}

// 制限モードの施設 (lib/facility-restriction.ts) の WBGT 表示の決まり。施設が選ぶのはオン・オフだけで、
// 位置は右上・大きさは中で固定、「警戒」(レベル 3) 以上のときだけ出し、観測点名・警戒ラベル・
// データ提供元はいつも出す。都道府県と観測点は MatchUp が設置時に入れた値を使う。
export function applyFacilityWbgtRules(cfg: WbgtConfig): WbgtConfig {
  return {
    ...cfg,
    position: 'TOP_RIGHT',
    size: 'M',
    sizeScale: 1,
    showSpotName: true,
    showLevelLabel: true,
    showCredit: true,
    mode: 'ALERT_ONLY',
    alertThreshold: 3,
  };
}
