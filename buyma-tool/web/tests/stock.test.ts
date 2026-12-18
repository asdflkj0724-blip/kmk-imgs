import { describe, expect, it } from 'vitest';
import {
  MappingSchema,
  PageStockSchema,
  applyMappingForm,
  checkedToday,
  firstImage,
  computeRows,
  defaultMapping,
  diffRows,
  guessAxis,
  isPreorder,
  mergeMapping,
  parseBuymaProductId,
  type Mapping,
  type PageStock,
} from '@/lib/stock';

// 本物のページの形をまねた、作り物の在庫（色3つ×サイズ2つ）
function page(q: Record<string, number | null> = {}): PageStock {
  const colors = [
    { vid: '1', name: '黑色现货', displayName: 'ブラック在庫あり' },
    { vid: '2', name: '白色', displayName: '白' },
    { vid: '3', name: '灰色（预售）', displayName: 'グレー（予約受付中）' },
  ];
  const sizes = [
    { vid: '11', name: 'S', displayName: 'S' },
    { vid: '12', name: 'M', displayName: 'M' },
  ];
  const skus = colors.flatMap((c) =>
    sizes.map((s) => {
      const k = `${c.vid}-${s.vid}`;
      return { skuId: k, propPath: `1627207:${c.vid};20509:${s.vid}`, quantity: k in q ? q[k] : 5, text: '' };
    })
  );
  return PageStockSchema.parse({
    source: 'taobao',
    itemId: '739073177991',
    url: 'https://item.taobao.com/item.htm?id=739073177991',
    title: 'テスト',
    props: [
      { pid: '1627207', name: '颜色分类', values: colors.map((c) => ({ ...c, image: '' })) },
      { pid: '20509', name: '尺码', values: sizes.map((s) => ({ ...s, image: '' })) },
    ],
    skus,
    itemQuantity: 30,
  });
}

function named(stock: PageStock): Mapping {
  const m = defaultMapping(stock);
  const names: Record<string, string> = { '1': 'ブラック', '2': 'ホワイト', '3': 'グレー', '11': 'S', '12': 'M' };
  for (const p of m.props) for (const v of p.values) v.buymaValue = names[v.vid];
  return m;
}

describe('在庫チェック：BUYMA に送る在庫状態を作る', () => {
  it('項目名から色・サイズを推測する（中国語・日本語・英語）', () => {
    expect(guessAxis('颜色分类')).toBe('color');
    expect(guessAxis('カラー')).toBe('color');
    expect(guessAxis('尺码')).toBe('size');
    expect(guessAxis('Size')).toBe('size');
    expect(guessAxis('套餐')).toBe('');
    const m = defaultMapping(page());
    expect(m.props.map((p) => p.buymaType)).toEqual(['color', 'size']);
    expect(m.props[0].values.every((v) => v.buymaValue === '' && !v.skip)).toBe(true);
  });

  it('予約販売は、中国語でも日本語に翻訳した名前でも見分ける。「现货」は在庫の意味にしない', () => {
    expect(isPreorder({ name: '灰色（预售）' })).toBe(true);
    expect(isPreorder({ name: 'grey', displayName: 'グレー（予約受付中）' })).toBe(true);
    expect(isPreorder({ name: '黑色现货', displayName: 'ブラック在庫あり' })).toBe(false);
  });

  it('在庫あり→買付可、0→在庫なし、予約→在庫なし＋お知らせ、読めない→在庫なし＋お知らせ', () => {
    const stock = page({ '1-12': 0, '2-11': null });
    const { rows, notices, problems } = computeRows(stock, named(stock));
    expect(problems).toEqual([]);
    const get = (c: string, s: string) => rows.find((r) => r.color === c && r.size === s);
    expect(get('ブラック', 'S')).toMatchObject({ status: 'available', reason: 'in_stock', quantity: 5 });
    expect(get('ブラック', 'M')).toMatchObject({ status: 'out', reason: 'sold_out' });
    expect(get('ホワイト', 'S')).toMatchObject({ status: 'out', reason: 'unknown' });
    expect(get('グレー', 'S')).toMatchObject({ status: 'out', reason: 'preorder' });
    expect(rows).toHaveLength(6);
    expect(notices.filter((n) => n.kind === 'preorder')).toHaveLength(2);
    expect(notices.filter((n) => n.kind === 'unknown').map((n) => n.label)).toEqual(['ホワイト・S（タオバオ：白 / S）']);
  });

  it('BUYMA での名前が決まっていない間は、送る内容を作らずに知らせる', () => {
    const stock = page();
    const { rows, problems } = computeRows(stock, defaultMapping(stock));
    expect(rows).toEqual([]);
    expect(problems[0]).toContain('まだ決まっていない');
  });

  it('タオバオの2色を BUYMA の1色にまとめたら、どちらかに在庫があれば買付可', () => {
    const stock = page({ '1-11': 0, '2-11': 3 });
    const m = named(stock);
    m.props[0].values[1].buymaValue = 'ブラック';
    const { rows } = computeRows(stock, m);
    expect(rows.find((r) => r.color === 'ブラック' && r.size === 'S')).toMatchObject({ status: 'available', quantity: 3 });
    expect(rows.filter((r) => r.color === 'ブラック')).toHaveLength(2);
  });

  it('「BUYMA に出さない」にした色は送らない', () => {
    const stock = page();
    const m = named(stock);
    m.props[0].values[2].skip = true;
    const { rows, notices } = computeRows(stock, m);
    expect(rows.some((r) => r.color === 'グレー')).toBe(false);
    expect(notices).toEqual([]);
  });

  it('タオバオにサイズの項目がない商品は、BUYMA のサイズを1つ決めて使う', () => {
    const stock = page();
    const m = named(stock);
    m.props[1].buymaType = '';
    expect(computeRows(stock, m).problems[0]).toContain('サイズ');
    m.fixed.size = 'FREE';
    const { rows } = computeRows(stock, m);
    expect(rows.map((r) => r.size)).toEqual(['FREE', 'FREE', 'FREE']);
  });

  it('前回 BUYMA に送った内容と比べて、変わったところだけを出す（初めては全部）', () => {
    const stock = page();
    const { rows } = computeRows(stock, named(stock));
    expect(diffRows(rows, null)).toHaveLength(6);
    const before = rows.map((r) => ({ ...r }));
    const after = computeRows(page({ '1-11': 0 }), named(stock)).rows;
    expect(diffRows(after, before)).toEqual([{ color: 'ブラック', size: 'S', from: 'available', to: 'out', reason: 'sold_out' }]);
  });

  it('ページに新しい色が出たら対応表に足し、今までの設定は残す', () => {
    const stock = page();
    const m = named(stock);
    const next = page();
    next.props[0].values.push({ vid: '4', name: '蓝色', displayName: '青', image: '' });
    const { mapping, added } = mergeMapping(m, next);
    expect(added).toBe(1);
    expect(mapping.props[0].values.map((v) => v.buymaValue)).toEqual(['ブラック', 'ホワイト', 'グレー', '']);
  });

  it('BUYMA の商品番号は、数字でも商品ページの URL でも受け付ける', () => {
    expect(parseBuymaProductId('12345678')).toBe('12345678');
    expect(parseBuymaProductId(' https://www.buyma.com/item/12345678/ ')).toBe('12345678');
    expect(parseBuymaProductId('https://example.com/12345678')).toBeNull();
    expect(parseBuymaProductId('abc')).toBeNull();
  });

  it('管理画面のフォームから対応表を作り直す（色を2つの項目に選ぶのは断る）', () => {
    const m = named(page());
    const form: Record<string, string> = { type_1627207: 'color', type_20509: 'size', val_1627207_1: ' 黒 ', skip_1627207_3: 'on', fixed_color: '', fixed_size: '' };
    const r = applyMappingForm(m, (k) => form[k] ?? '', (k) => k in form);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(MappingSchema.parse(r.mapping)).toBeTruthy();
      expect(r.mapping.props[0].values[0].buymaValue).toBe('黒');
      expect(r.mapping.props[0].values[2].skip).toBe(true);
    }
    form.type_20509 = 'color';
    expect(applyMappingForm(m, (k) => form[k] ?? '', (k) => k in form)).toEqual({ ok: false, error: 'dup_axis' });
  });

  it('ページから読んだ在庫の形がおかしければ受け付けない', () => {
    expect(PageStockSchema.safeParse({ ...page(), itemId: 'abc' }).success).toBe(false);
    expect(PageStockSchema.safeParse({ ...page(), skus: [{ skuId: '1', propPath: 'x', quantity: -1 }] }).success).toBe(false);
  });

  it('どの商品をいつチェックしたか：写真と「今日チェック済みか」（日本時間で判断）', () => {
    const stock = page();
    expect(firstImage(stock)).toBe('');
    stock.props[0].values[1].image = '//img.example.test/w.jpg';
    expect(firstImage(stock)).toBe('https://img.example.test/w.jpg');
    const now = new Date('2026-12-18T15:30:00Z'); // 日本時間 12/19 0:30
    expect(checkedToday('2026-12-18T15:10:00Z', now)).toBe(true); // 日本時間 12/19 0:10
    expect(checkedToday('2026-12-18T14:50:00Z', now)).toBe(false); // 日本時間 12/18 23:50
    expect(checkedToday(null, now)).toBe(false);
  });
});
