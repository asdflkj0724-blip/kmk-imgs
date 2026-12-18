import { describe, expect, it } from 'vitest';
import { DEFAULT_PRICING, type PricingSettings } from '@/lib/pricing';
import {
  calculateMercariPrice,
  composeMercariDescription,
  fitDescription,
  fitMercariTitle,
  MERCARI_DESCRIPTION_MAX,
  mercariPriceError,
  mercariShipping,
} from '@/lib/mercari';

const base: PricingSettings = {
  ...DEFAULT_PRICING,
  fxMarkupRate: 0,
  agentFeeRate: 0,
  domesticShippingCny: 0,
  internationalShippingJpy: 1000,
  otherCostJpy: 0,
  dutyRate: 0,
  buymaFeeRate: 0.077,
  profitMode: 'margin',
  profitRate: 0.2,
  minProfitJpy: 0,
  roundTo: 100,
};

describe('メルカリの商品名', () => {
  it('40文字以内はそのまま', () => {
    expect(fitMercariTitle('ウール ワイドパンツ グレー')).toBe('ウール ワイドパンツ グレー');
  });
  it('40文字を超えたら区切りで切る（全角も1文字）', () => {
    const t = 'ダブルフェイス ウール ロングコート きれいめ 秋冬 キャメル ベージュ ブラック グレー ネイビー';
    const r = fitMercariTitle(t);
    expect(Array.from(r).length).toBeLessThanOrEqual(40);
    expect(t.startsWith(r)).toBe(true);
    expect(r.endsWith(' ')).toBe(false);
  });
});

describe('メルカリの説明文', () => {
  it('BUYMA のテンプレートは付けず、見出しをそろえる', () => {
    const d = composeMercariDescription({
      description: 'やわらかいウールのパンツです。',
      colors: [{ original: '灰色', ja: 'グレー' }],
      sizes: [{ original: 'S', ja: 'S' }, { original: 'M', ja: 'M' }],
      sizeNote: 'S：ウエスト64cm',
      material: 'ウール',
    });
    expect(d).toBe('【商品について】\nやわらかいウールのパンツです。\n\n【カラー】\nグレー\n\n【サイズ】\nS / M\nS：ウエスト64cm\n\n【素材】\nウール');
  });
  it('1000文字を超えたら行の切れ目で切る', () => {
    const long = Array.from({ length: 60 }, (_, i) => `${i}行目の説明です。ここに文章が入ります。`).join('\n');
    const r = fitDescription(long);
    expect(Array.from(r).length).toBeLessThanOrEqual(MERCARI_DESCRIPTION_MAX);
    expect(r.endsWith('ここに文章が入ります。')).toBe(true);
  });
});

describe('メルカリの販売価格', () => {
  it('手数料10%と送料（出品者負担）で計算する', () => {
    // 費用 = 100元×20円 + 国際送料1600 + メルカリ送料750 = 4350。売値 = 4350 / (1-0.1-0.2) = 6214 → 6300
    const r = calculateMercariPrice(100, 20, base, 1600, 750);
    expect(r.totalCostJpy).toBe(4350);
    expect(r.salePriceJpy).toBe(6300);
    expect(r.buymaFeeJpy).toBe(630);
  });
  it('300円より安くはしない', () => {
    const r = calculateMercariPrice(1, 1, { ...base, profitMode: 'fixed', addJpy: 0, internationalShippingJpy: 0 }, null, 0);
    expect(r.salePriceJpy).toBe(300);
    expect(r.buymaFeeJpy).toBe(30);
  });
  it('赤字ならメルカリの手数料として知らせる', () => {
    const r = calculateMercariPrice(100, 20, { ...base, profitMode: 'fixed', addJpy: 0 }, 1600, 750);
    expect(r.warning).toContain('メルカリ の手数料');
  });
  it('高すぎる価格は知らせる', () => {
    expect(mercariPriceError(10_000_000)).toMatch(/付けられません/);
    expect(mercariPriceError(5000)).toBeNull();
  });
  it('送料の区分から配送方法を決める', () => {
    expect(mercariShipping(900)).toEqual({ method: 'らくらくメルカリ便（ネコポス）', jpy: 210, known: true });
    expect(mercariShipping(null).known).toBe(false);
  });
});
