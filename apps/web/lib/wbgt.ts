// 環境省 熱中症予防情報サイト WBGT (暑さ指数) 連携。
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

// WBGT 警戒レベル (°C → level 1-5)。環境省「日常生活に関する指針」準拠。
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

// 端末ごとの表示設定 (Player.wbgtConfigJson)
export const WbgtConfigSchema = z.object({
  enabled: z.boolean().default(false),
  prefecture: z.enum(PREFECTURES).optional(),
  position: z.enum(['TOP_RIGHT', 'BOTTOM_RIGHT', 'TOP_LEFT', 'BOTTOM_LEFT']).default('TOP_RIGHT'),
  size: z.enum(['S', 'M', 'L']).default('M'),
  // Phase 1 は ALWAYS のみ。BETWEEN_ADS / INTERVAL / ALERT_ONLY は Phase 2。
  mode: z.enum(['ALWAYS']).default('ALWAYS'),
});
export type WbgtConfig = z.infer<typeof WbgtConfigSchema>;

export function parseWbgtConfig(raw: unknown): WbgtConfig {
  const r = WbgtConfigSchema.safeParse(raw ?? {});
  if (r.success) return r.data;
  return { enabled: false, position: 'TOP_RIGHT', size: 'M', mode: 'ALWAYS' };
}

// /api/player/config が返すブロック
export type WbgtPlayerPayload = {
  enabled: boolean;
  prefecture: Prefecture;
  wbgtC: number;
  level: WbgtLevel;
  levelLabel: string;
  measuredAt: string; // ISO
  position: WbgtConfig['position'];
  size: WbgtConfig['size'];
  mode: WbgtConfig['mode'];
};

// MOE API レスポンス1行
const SurveyRowSchema = z.object({
  wbgt_no: z.number(),
  wbgt_date: z.string(),
  pref_cd: z.number(),
  wbgt_WO: z.string(),
});

const SurveyResponseSchema = z.object({
  status: z.string(),
  data: z.array(SurveyRowSchema).optional(),
  count: z.number().optional(),
});

export type WbgtSurveyRow = z.infer<typeof SurveyRowSchema>;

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
