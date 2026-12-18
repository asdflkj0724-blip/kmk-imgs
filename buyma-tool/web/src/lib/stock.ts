/**
 * 在庫チェック：タオバオ・天猫で読んだ在庫を、BUYMA の色・サイズごとの在庫状態に直す。
 *
 * 決めたルール（2026年12月18日）
 * - 在庫あり（数が1以上）→ 買付可
 * - 売り切れ（数が0）→ 在庫なし
 * - 予約販売（名前に「预售」「预定」「予約」など）→ 在庫なし（お知らせする）
 * - 判断できない（数が読めない）→ 在庫なし（お知らせする）
 * 色・サイズは名前ではなく、タオバオの番号（vid）で見分ける。
 */
import { z } from 'zod';

export const PageStockSchema = z.object({
  source: z.enum(['taobao', 'tmall']),
  itemId: z.string().regex(/^\d{1,30}$/),
  url: z.string().url().max(2000),
  title: z.string().max(300).default(''),
  props: z
    .array(
      z.object({
        pid: z.string().max(40),
        name: z.string().max(100),
        values: z
          .array(
            z.object({
              vid: z.string().max(40),
              name: z.string().max(200),
              displayName: z.string().max(200).default(''),
              image: z.string().max(2000).default(''),
            })
          )
          .max(300),
      })
    )
    .max(10),
  skus: z
    .array(
      z.object({
        skuId: z.string().max(40),
        propPath: z.string().max(400),
        quantity: z.number().int().min(0).nullable(),
        text: z.string().max(100).default(''),
      })
    )
    .max(3000),
  itemQuantity: z.number().int().min(0).nullable().default(null),
});
export type PageStock = z.infer<typeof PageStockSchema>;

export type BuymaAxis = 'color' | 'size' | '';
export type MappingValue = { vid: string; name: string; displayName: string; image: string; buymaValue: string; skip: boolean };
export type MappingProp = { pid: string; name: string; buymaType: BuymaAxis; values: MappingValue[] };
export type Mapping = { props: MappingProp[]; fixed: { color: string; size: string } };

export type StockStatus = 'available' | 'out';
export type Reason = 'in_stock' | 'sold_out' | 'preorder' | 'unknown' | 'no_sku';
export type Row = { color: string; size: string; status: StockStatus; reason: Reason; quantity: number | null };
export type Notice = { kind: 'preorder' | 'unknown'; label: string };
export type Change = { color: string; size: string; from: StockStatus | null; to: StockStatus; reason: Reason };

export const REASON_LABELS: Record<Reason, string> = {
  in_stock: '在庫あり',
  sold_out: '売り切れ',
  preorder: '予約販売のため在庫なし',
  unknown: '判断できないため在庫なし',
  no_sku: 'タオバオにこの組み合わせがない',
};
export const STATUS_LABELS: Record<StockStatus, string> = { available: '買付可', out: '在庫なし' };

const PREORDER = /预售|預售|预定|預定|预约|預約|予約|予售|プレセール|pre-?sale|pre-?order/i;
export const isPreorder = (v: { name: string; displayName?: string }) => PREORDER.test(v.name) || PREORDER.test(v.displayName || '');

/** 項目名から、BUYMA の色・サイズのどちらに当たるかを推測する（あとで管理画面で直せる） */
export function guessAxis(name: string): BuymaAxis {
  if (/颜色|顏色|色|カラー|colou?r/i.test(name)) return 'color';
  if (/尺码|尺碼|尺寸|码|サイズ|size/i.test(name)) return 'size';
  return '';
}

/** 初めて登録するときの対応表。BUYMA 側の名前はまだ空（あなたが入れる） */
export function defaultMapping(stock: PageStock): Mapping {
  const used = new Set<BuymaAxis>();
  const props = stock.props.map((p) => {
    let t = guessAxis(p.name);
    if (t && used.has(t)) t = '';
    if (t) used.add(t);
    return { pid: p.pid, name: p.name, buymaType: t, values: p.values.map((v) => ({ ...v, buymaValue: '', skip: false })) };
  });
  return { props, fixed: { color: '', size: '' } };
}

/** 2回目以降：ページに新しく出てきた色・サイズを対応表に足す（今までの設定は消さない）。表示名と写真は新しくする */
export function mergeMapping(old: Mapping, stock: PageStock): { mapping: Mapping; added: number } {
  let added = 0;
  const props = [...old.props];
  for (const p of stock.props) {
    let mp = props.find((x) => x.pid === p.pid);
    if (!mp) {
      mp = { pid: p.pid, name: p.name, buymaType: '', values: [] };
      props.push(mp);
    }
    for (const v of p.values) {
      const mv = mp.values.find((x) => x.vid === v.vid);
      if (mv) {
        mv.name = v.name;
        if (v.displayName) mv.displayName = v.displayName;
        if (v.image) mv.image = v.image;
      } else {
        mp.values.push({ ...v, buymaValue: '', skip: false });
        added++;
      }
    }
  }
  return { mapping: { props, fixed: old.fixed }, added };
}

const key = (color: string, size: string) => `${color}\u0000${size}`;

/**
 * BUYMA に送る在庫状態を作る。
 * problems があるとき（対応表が途中など）は、その組み合わせは作らない（BUYMA には送れない）。
 */
export function computeRows(stock: PageStock, mapping: Mapping): { rows: Row[]; notices: Notice[]; problems: string[] } {
  const problems: string[] = [];
  const notices: Notice[] = [];
  const colorProp = mapping.props.find((p) => p.buymaType === 'color');
  const sizeProp = mapping.props.find((p) => p.buymaType === 'size');
  if (!colorProp && !mapping.fixed.color) problems.push('BUYMA の「色」に当たる項目が決まっていません');
  if (!sizeProp && !mapping.fixed.size) problems.push('BUYMA の「サイズ」に当たる項目が決まっていません');

  const valueOf = (p: MappingProp | undefined, vid: string | undefined) => (p && vid ? p.values.find((v) => v.vid === vid) : undefined);
  const unset = new Set<string>();
  const acc = new Map<string, { color: string; size: string; avail: boolean; qty: number; reasons: Set<Reason>; labels: Set<string> }>();

  for (const sku of stock.skus) {
    const pairs = new Map(
      sku.propPath
        .split(';')
        .filter(Boolean)
        .map((pv) => pv.split(':') as [string, string])
    );
    let skipped = false;
    let missing = false;
    const parts: { axis: BuymaAxis; v: MappingValue }[] = [];
    for (const p of mapping.props) {
      const v = valueOf(p, pairs.get(p.pid));
      if (!v) continue;
      if (v.skip) skipped = true;
      if (p.buymaType && !v.skip && !v.buymaValue.trim()) {
        unset.add(v.displayName || v.name);
        missing = true;
      }
      parts.push({ axis: p.buymaType, v });
    }
    if (skipped || missing) continue;
    const color = colorProp ? parts.find((x) => x.axis === 'color')?.v.buymaValue.trim() : mapping.fixed.color.trim();
    const size = sizeProp ? parts.find((x) => x.axis === 'size')?.v.buymaValue.trim() : mapping.fixed.size.trim();
    if (!color || !size) continue;

    const preorder = parts.some((x) => isPreorder(x.v));
    const label = parts.map((x) => x.v.displayName || x.v.name).join(' / ');
    let reason: Reason;
    if (preorder) reason = 'preorder';
    else if (sku.quantity === null) reason = 'unknown';
    else reason = sku.quantity > 0 ? 'in_stock' : 'sold_out';

    const k = key(color, size);
    const a = acc.get(k) || { color, size, avail: false, qty: 0, reasons: new Set<Reason>(), labels: new Set<string>() };
    if (reason === 'in_stock') {
      a.avail = true;
      a.qty += sku.quantity || 0;
    }
    a.reasons.add(reason);
    if (reason === 'preorder' || reason === 'unknown') a.labels.add(label);
    acc.set(k, a);
  }
  if (unset.size) problems.push(`BUYMA での名前がまだ決まっていない色・サイズがあります：${[...unset].slice(0, 10).join('、')}`);

  // BUYMA には、色×サイズの全部の組み合わせを送る必要がある（タオバオにない組み合わせは在庫なし）
  const colors = colorProp ? uniq(colorProp.values.filter((v) => !v.skip && v.buymaValue.trim()).map((v) => v.buymaValue.trim())) : [mapping.fixed.color.trim()];
  const sizes = sizeProp ? uniq(sizeProp.values.filter((v) => !v.skip && v.buymaValue.trim()).map((v) => v.buymaValue.trim())) : [mapping.fixed.size.trim()];
  const rows: Row[] = [];
  const seen = new Set<string>();
  for (const color of colors) {
    for (const size of sizes) {
      if (!color || !size) continue;
      const a = acc.get(key(color, size));
      if (!a) {
        rows.push({ color, size, status: 'out', reason: 'no_sku', quantity: null });
        continue;
      }
      if (a.avail) {
        rows.push({ color, size, status: 'available', reason: 'in_stock', quantity: a.qty });
        continue;
      }
      const reason: Reason = a.reasons.has('unknown') ? 'unknown' : a.reasons.has('preorder') ? 'preorder' : 'sold_out';
      rows.push({ color, size, status: 'out', reason, quantity: reason === 'sold_out' ? 0 : null });
      if (reason === 'unknown' || reason === 'preorder') {
        for (const label of a.labels) {
          const n = `${color}・${size}（タオバオ：${label}）`;
          if (!seen.has(reason + n)) {
            seen.add(reason + n);
            notices.push({ kind: reason, label: n });
          }
        }
      }
    }
  }
  return { rows, notices, problems };
}

function uniq<T>(a: T[]): T[] {
  return [...new Set(a)];
}

/** 前回 BUYMA に送った内容と比べて、変わったところだけを出す（初めてなら全部） */
export function diffRows(rows: Row[], lastSent: Row[] | null): Change[] {
  const prev = new Map((lastSent || []).map((r) => [key(r.color, r.size), r.status]));
  return rows
    .filter((r) => !lastSent || prev.get(key(r.color, r.size)) !== r.status)
    .map((r) => ({ color: r.color, size: r.size, from: lastSent ? (prev.get(key(r.color, r.size)) ?? null) : null, to: r.status, reason: r.reason }));
}

/** BUYMA の商品番号：数字か、商品ページの URL（https://www.buyma.com/item/12345678/）から取り出す */
export function parseBuymaProductId(input: string): string | null {
  const s = input.trim();
  if (!s) return null;
  if (/^\d{4,15}$/.test(s)) return s;
  const m = s.match(/buyma\.com\/item\/(\d{4,15})/);
  return m ? m[1] : null;
}

/** 対応表の形が正しいか（管理画面から保存するとき・データベースから読むとき） */
export const MappingSchema = z.object({
  props: z
    .array(
      z.object({
        pid: z.string().max(40),
        name: z.string().max(100),
        buymaType: z.enum(['color', 'size', '']),
        values: z
          .array(
            z.object({
              vid: z.string().max(40),
              name: z.string().max(200),
              displayName: z.string().max(200).default(''),
              image: z.string().max(2000).default(''),
              buymaValue: z.string().max(100).default(''),
              skip: z.boolean().default(false),
            })
          )
          .max(300),
      })
    )
    .max(10),
  fixed: z.object({ color: z.string().max(100).default(''), size: z.string().max(100).default('') }),
});

/**
 * 管理画面のフォームから対応表を作り直す。
 * 項目：type_<pid>（color / size / 空）、val_<pid>_<vid>（BUYMA での名前）、skip_<pid>_<vid>（BUYMA に出さない）、
 * fixed_color / fixed_size（タオバオに色やサイズの項目がない商品で使う、BUYMA 側の名前）
 */
export function applyMappingForm(
  cur: Mapping,
  get: (k: string) => string,
  has: (k: string) => boolean
): { ok: true; mapping: Mapping } | { ok: false; error: 'dup_axis' | 'too_long' } {
  const counts = { color: 0, size: 0 };
  const props: MappingProp[] = [];
  for (const p of cur.props) {
    const t = get(`type_${p.pid}`);
    const buymaType: BuymaAxis = t === 'color' || t === 'size' ? t : '';
    if (buymaType) counts[buymaType]++;
    const values: MappingValue[] = [];
    for (const v of p.values) {
      const buymaValue = get(`val_${p.pid}_${v.vid}`).trim();
      if (buymaValue.length > 100) return { ok: false, error: 'too_long' };
      values.push({ ...v, buymaValue, skip: has(`skip_${p.pid}_${v.vid}`) });
    }
    props.push({ ...p, buymaType, values });
  }
  if (counts.color > 1 || counts.size > 1) return { ok: false, error: 'dup_axis' };
  const fixed = { color: get('fixed_color').trim(), size: get('fixed_size').trim() };
  if (fixed.color.length > 100 || fixed.size.length > 100) return { ok: false, error: 'too_long' };
  return { ok: true, mapping: { props, fixed } };
}

/** 商品の写真（最初に写真がある色）。どの商品をチェックしたか、ひと目で分かるようにするため */
export function firstImage(stock: { props: { values: { image: string }[] }[] } | null | undefined): string {
  for (const p of stock?.props ?? []) for (const v of p.values) if (v.image) return v.image.startsWith('//') ? `https:${v.image}` : v.image;
  return '';
}

/** 日本時間の日付（YYYY-MM-DD） */
export const jstDate = (d: Date) => new Date(d.getTime() + 9 * 3600_000).toISOString().slice(0, 10);

/** 日本時間で「今日」チェックしたか */
export function checkedToday(iso: string | null | undefined, now = new Date()): boolean {
  return !!iso && jstDate(new Date(iso)) === jstDate(now);
}
