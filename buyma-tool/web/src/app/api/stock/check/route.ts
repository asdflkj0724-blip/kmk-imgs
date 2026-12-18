/**
 * 在庫チェック（拡張機能から呼ぶ）。
 * あなたが開いたタオバオ・天猫のページから拡張機能が読んだ在庫を受け取り、
 * BUYMA の色・サイズごとの在庫状態と、前回 BUYMA に送った内容との違いを返す。
 * ここではまだ BUYMA には何も送らない（送るのは段階4）。
 */
import { z } from 'zod';
import { getRequestUser } from '@/lib/auth';
import { json, preflight, siteUrl } from '@/lib/http';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { MappingSchema, PageStockSchema, computeRows, defaultMapping, diffRows, firstImage, mergeMapping, type Row } from '@/lib/stock';

export const OPTIONS = preflight;

const Body = z.object({ stock: PageStockSchema, register: z.boolean().optional() });

export async function POST(req: Request) {
  const user = await getRequestUser(req);
  if (!user) return json(req, { error: 'ログインしてください' }, 401);
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json(req, { error: 'ページから読んだ在庫の形が正しくありません' }, 400);
  const { stock, register } = parsed.data;
  const now = new Date().toISOString();
  const db = supabaseAdmin();

  const { data: found, error } = await db
    .from('stock_items')
    .select('id, mapping, buyma_product_id, last_sent, last_checked_at')
    .eq('user_id', user.id)
    .eq('source', stock.source)
    .eq('item_id', stock.itemId)
    .maybeSingle();
  if (error) return json(req, { error: '読み込みに失敗しました' }, 500);

  let item = found;
  let added = 0;
  // 前回チェックした日時（今回の保存の前に覚えておく）
  const prevCheckedAt: string | null = found?.last_checked_at ?? null;
  // どの商品をチェックしたかを、拡張機能の画面に出すための情報
  const product = { title: stock.title, image: firstImage(stock), url: stock.url, checkedAt: now, prevCheckedAt };
  if (!item) {
    if (!register) return json(req, { registered: false, product });
    const mapping = defaultMapping(stock);
    const { data: created, error: insErr } = await db
      .from('stock_items')
      .insert({
        user_id: user.id,
        source: stock.source,
        item_id: stock.itemId,
        source_url: stock.url,
        title: stock.title,
        mapping,
        last_checked: stock,
        last_checked_at: now,
      })
      .select('id, mapping, buyma_product_id, last_sent, last_checked_at')
      .single();
    if (insErr || !created) return json(req, { error: '登録に失敗しました' }, 500);
    item = created;
  } else {
    const old = MappingSchema.safeParse(item.mapping);
    const merged = mergeMapping(old.success ? old.data : defaultMapping(stock), stock);
    added = merged.added;
    item.mapping = merged.mapping;
    const { error: upErr } = await db
      .from('stock_items')
      .update({ mapping: merged.mapping, title: stock.title || undefined, source_url: stock.url, last_checked: stock, last_checked_at: now, updated_at: now })
      .eq('id', item.id)
      .eq('user_id', user.id);
    if (upErr) return json(req, { error: '保存に失敗しました' }, 500);
  }

  const mapping = MappingSchema.parse(item.mapping);
  const { rows, notices, problems } = computeRows(stock, mapping);
  const lastSent = Array.isArray(item.last_sent) ? (item.last_sent as Row[]) : null;
  if (!item.buyma_product_id) problems.unshift('BUYMA の商品番号がまだ登録されていません');
  return json(req, {
    registered: true,
    product,
    summary: {
      combos: stock.skus.length,
      available: rows.filter((r) => r.status === 'available').length,
      out: rows.filter((r) => r.status === 'out').length,
    },
    id: item.id,
    editUrl: `${siteUrl()}/dashboard/stock/${item.id}`,
    buymaProductId: item.buyma_product_id,
    added,
    problems,
    rows,
    notices,
    changes: problems.length ? [] : diffRows(rows, lastSent),
    firstTime: !lastSent,
  });
}
