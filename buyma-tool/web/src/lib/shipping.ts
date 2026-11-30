/**
 * 送料の区分。服の大きさ・重さで決まる（計算式の「送料」に入る金額）。
 * まず商品名・カテゴリの言葉で決め（決まりどおりに）、決まらなければ AI の判断を使う。
 * どちらでも決まらなければ null（価格を出さず、赤い表示で知らせる）。
 */
export const SHIPPING_TIERS = [
  { jpy: 900, label: 'ネコポス（タンクトップ・半袖Tシャツなど）' },
  { jpy: 1400, label: 'カットソー・ワンピースなど' },
  { jpy: 1600, label: 'パーカー・トレーナー・パンツ・スカートなど' },
  { jpy: 2000, label: 'ジャケット・靴など' },
] as const;

export type ShippingJpy = (typeof SHIPPING_TIERS)[number]['jpy'];

// 大きい区分から順に調べる（「半袖ワンピース」はワンピース、「デニムジャケット」はジャケット）
const RULES: { jpy: ShippingJpy; re: RegExp }[] = [
  { jpy: 2000, re: /ジャケット|コート|ブルゾン|アウター|ジャンパー|靴|シューズ|スニーカー|ブーツ|サンダル|パンプス|ローファー|ミュール/ },
  { jpy: 1600, re: /パーカー|フーディ|トレーナー|スウェット|パンツ|ジーンズ|デニム|スラックス|ズボン|スカート|ニット|セーター|カーディガン/ },
  { jpy: 1400, re: /カットソー|ワンピース|ロンT|長袖|ブラウス|シャツ/ },
  { jpy: 900, re: /タンクトップ|キャミソール|キャミ|ノースリーブ|半袖|Tシャツ|ティーシャツ/ },
];

/** 言葉から送料を決める（決まらなければ null）。Tシャツの「シャツ」で 1400 にならないよう、Tシャツは先に外す */
export function shippingByWords(text: string): ShippingJpy | null {
  const t = String(text || '').normalize('NFKC').replace(/T\s*シャツ|ティーシャツ/gi, 'Tシャツ');
  for (const r of RULES) {
    const probe = r.jpy === 1400 ? t.replace(/Tシャツ/g, '') : t;
    if (r.re.test(probe)) return r.jpy;
  }
  return null;
}

export function isShippingJpy(n: unknown): n is ShippingJpy {
  return SHIPPING_TIERS.some((t) => t.jpy === n);
}

export function shippingLabel(jpy: number | null | undefined): string {
  return SHIPPING_TIERS.find((t) => t.jpy === jpy)?.label ?? '';
}

/**
 * 商品名 → カテゴリ → AI の判断 の順で送料を決める。
 * 商品名を先に見るのは、カテゴリ名（「Tシャツ・カットソー」など）に区分の違う言葉が並ぶことがあるため。
 */
export function decideShipping(
  title: string,
  category: string,
  aiChoice: string | null | undefined
): { jpy: ShippingJpy | null; by: 'words' | 'ai' | null } {
  const w = shippingByWords(title) ?? shippingByWords(category);
  if (w) return { jpy: w, by: 'words' };
  const n = Number(aiChoice);
  if (isShippingJpy(n)) return { jpy: n, by: 'ai' };
  return { jpy: null, by: null };
}
