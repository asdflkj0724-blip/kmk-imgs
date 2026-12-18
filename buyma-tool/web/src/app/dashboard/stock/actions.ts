'use server';
/** 在庫チェックの対応表を保存・削除する（サーバーの中だけで動く） */
import { redirect } from 'next/navigation';
import { requireSession } from '../session';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { applyMappingForm, MappingSchema, parseBuymaProductId } from '@/lib/stock';

const str = (v: FormDataEntryValue | null) => (typeof v === 'string' ? v : '');
const UUID = /^[0-9a-f-]{36}$/;

export async function saveMapping(form: FormData) {
  const { user } = await requireSession();
  const id = str(form.get('id'));
  if (!UUID.test(id)) redirect('/dashboard/stock?error=bad_id');
  const db = supabaseAdmin();
  const { data: item } = await db.from('stock_items').select('mapping').eq('id', id).eq('user_id', user.id).maybeSingle();
  if (!item) redirect('/dashboard/stock?error=not_found');
  const cur = MappingSchema.safeParse(item.mapping);
  if (!cur.success) redirect(`/dashboard/stock/${id}?error=broken`);

  const rawPid = str(form.get('buyma_product')).trim();
  const productId = rawPid ? parseBuymaProductId(rawPid) : null;
  if (rawPid && !productId) redirect(`/dashboard/stock/${id}?error=bad_product`);

  const result = applyMappingForm(cur.data, (k) => str(form.get(k)), (k) => form.get(k) !== null);
  if (!result.ok) redirect(`/dashboard/stock/${id}?error=${result.error}`);

  const { error } = await db
    .from('stock_items')
    .update({ mapping: result.mapping, buyma_product_id: productId, updated_at: new Date().toISOString() })
    .eq('id', id)
    .eq('user_id', user.id);
  redirect(error ? `/dashboard/stock/${id}?error=save` : `/dashboard/stock/${id}?saved=1`);
}

export async function deleteItem(form: FormData) {
  const { user } = await requireSession();
  const id = str(form.get('id'));
  if (!UUID.test(id)) redirect('/dashboard/stock?error=bad_id');
  await supabaseAdmin().from('stock_items').delete().eq('id', id).eq('user_id', user.id);
  redirect('/dashboard/stock?deleted=1');
}
