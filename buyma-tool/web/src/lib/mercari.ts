/**
 * メルカリ（個人の通常出品）向けの出品データ。
 * 仕入れて手元に届いた商品を出品する前提（メルカリは手元にない商品の出品＝無在庫出品を禁止している）。
 *
 * 数字は 2026年12月時点の目安。メルカリの料金が変わったら、ここを直す。
 */
import type { Generated } from './ai';
import { calculatePrice, type PriceBreakdown, type PricingSettings } from './pricing';
import type { ShippingJpy } from './shipping';

/** 商品名の上限（全角・半角とも1文字） */
export const MERCARI_TITLE_MAX = 40;
/** 商品の説明の上限 */
export const MERCARI_DESCRIPTION_MAX = 1000;
/** 販売手数料（売れた価格の10%） */
export const MERCARI_FEE_RATE = 0.1;
/** 出品できる価格の幅 */
export const MERCARI_PRICE_MIN = 300;
export const MERCARI_PRICE_MAX = 9_999_999;

/**
 * 荷物の大きさ（BUYMA の送料の区分）から決める、メルカリの配送方法と送料の目安（送料込み＝出品者負担）。
 * 宅急便コンパクトは専用の箱代（70円）を足している。
 */
export const MERCARI_SHIPPING: Record<ShippingJpy, { method: string; jpy: number }> = {
  900: { method: 'らくらくメルカリ便（ネコポス）', jpy: 210 },
  1400: { method: 'らくらくメルカリ便（宅急便コンパクト）', jpy: 520 },
  1600: { method: 'らくらくメルカリ便（宅急便 60サイズ）', jpy: 750 },
  2000: { method: 'らくらくメルカリ便（宅急便 80サイズ）', jpy: 850 },
};
/** 大きさが決められないときの目安 */
export const MERCARI_SHIPPING_UNKNOWN = { method: 'らくらくメルカリ便（大きさに合わせて選ぶ）', jpy: 750 };

export function mercariShipping(tier: ShippingJpy | null | undefined): { method: string; jpy: number; known: boolean } {
  const s = tier ? MERCARI_SHIPPING[tier] : undefined;
  return s ? { ...s, known: true } : { ...MERCARI_SHIPPING_UNKNOWN, known: false };
}

/** 上限を超えたら、区切り（スペース・記号）のところで切る（1文字ずつ数える） */
export function fitMercariTitle(title: string, max = MERCARI_TITLE_MAX): string {
  const t = String(title || '').replace(/\s+/g, ' ').trim();
  const chars = Array.from(t);
  if (chars.length <= max) return t;
  const cut = chars.slice(0, max).join('');
  const m = cut.match(/^(.*)[\s　\/／・|｜【】「」()（）-]/);
  return (m && Array.from(m[1]).length >= max * 0.6 ? m[1] : cut).trim();
}

/** 説明文：【商品について】→【カラー】→【サイズ】→【素材】。BUYMA の配送・関税のテンプレートは付けない */
export function composeMercariDescription(g: Pick<Generated, 'description' | 'colors' | 'sizes' | 'sizeNote' | 'material'>): string {
  const parts = ['【商品について】\n' + g.description.trim()];
  if (g.colors.length) parts.push('【カラー】\n' + g.colors.map((c) => c.ja).join(' / '));
  const sizeLines = [g.sizes.map((s) => s.ja).join(' / '), g.sizeNote.trim()].filter(Boolean);
  if (sizeLines.length) parts.push('【サイズ】\n' + sizeLines.join('\n'));
  if (g.material) parts.push('【素材】\n' + g.material);
  return fitDescription(parts.join('\n\n'));
}

/** 上限を超えたら、段落・行の切れ目で切る */
export function fitDescription(text: string, max = MERCARI_DESCRIPTION_MAX): string {
  const t = String(text || '').trim();
  const chars = Array.from(t);
  if (chars.length <= max) return t;
  const cut = chars.slice(0, max).join('');
  const at = cut.lastIndexOf('\n');
  return (at >= max * 0.6 ? cut.slice(0, at) : cut).trim();
}

/**
 * メルカリの販売価格。設定の計算方法はそのままで、手数料をメルカリの10%にし、
 * 送料（出品者負担）を費用に足す。300円未満にはしない。
 */
export function calculateMercariPrice(
  cost: number,
  fxRate: number,
  settings: PricingSettings,
  shippingTier: ShippingJpy | null,
  mercariShippingJpy: number
): PriceBreakdown {
  const s: PricingSettings = {
    ...settings,
    buymaFeeRate: MERCARI_FEE_RATE,
    otherCostJpy: settings.otherCostJpy + mercariShippingJpy,
  };
  const b = calculatePrice(cost, fxRate, s, shippingTier, 'メルカリ');
  if (b.salePriceJpy >= MERCARI_PRICE_MIN) return b;
  // 300円より安くなったときは、300円にして利益を計算し直す
  const sale = MERCARI_PRICE_MIN;
  const fee = Math.round(sale * MERCARI_FEE_RATE);
  const profit = sale - fee - b.totalCostJpy;
  return {
    ...b,
    salePriceJpy: sale,
    buymaFeeJpy: fee,
    profitJpy: profit,
    profitRateOfSale: Math.round((profit / sale) * 1000) / 1000,
    warning: profit < 0 ? b.warning : '',
  };
}

export function mercariPriceError(price: number | null | undefined): string | null {
  if (price == null) return null;
  if (price > MERCARI_PRICE_MAX) return `メルカリでは ${MERCARI_PRICE_MAX.toLocaleString('ja-JP')}円より高い価格は付けられません`;
  return null;
}
