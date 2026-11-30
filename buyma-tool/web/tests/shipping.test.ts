import { describe, expect, it } from 'vitest';
import { decideShipping, shippingByWords } from '@/lib/shipping';

describe('送料の区分', () => {
  it('商品の種類の言葉で決める', () => {
    expect(shippingByWords('リブ タンクトップ')).toBe(900);
    expect(shippingByWords('ゆったり 半袖Tシャツ')).toBe(900);
    expect(shippingByWords('長袖Tシャツ')).toBe(1400);
    expect(shippingByWords('ボーダー カットソー')).toBe(1400);
    expect(shippingByWords('半袖 ワンピース')).toBe(1400);
    expect(shippingByWords('オーバーサイズ パーカー')).toBe(1600);
    expect(shippingByWords('ワイド デニムパンツ')).toBe(1600);
    expect(shippingByWords('プリーツ スカート')).toBe(1600);
    expect(shippingByWords('デニムジャケット')).toBe(2000);
    expect(shippingByWords('厚底スニーカー')).toBe(2000);
    expect(shippingByWords('ショルダーバッグ')).toBeNull();
  });
  it('商品名 → カテゴリ → AI の順', () => {
    expect(decideShipping('タンクトップ', 'トップス > Tシャツ・カットソー', '1400')).toEqual({ jpy: 900, by: 'words' });
    expect(decideShipping('MAMC トップス', 'トップス > Tシャツ・カットソー', 'unknown')).toEqual({ jpy: 1400, by: 'words' });
    expect(decideShipping('ベスト', 'トップス > ベスト', '1600')).toEqual({ jpy: 1600, by: 'ai' });
    expect(decideShipping('ミニ バッグ', 'バッグ', 'unknown')).toEqual({ jpy: null, by: null });
  });
});
