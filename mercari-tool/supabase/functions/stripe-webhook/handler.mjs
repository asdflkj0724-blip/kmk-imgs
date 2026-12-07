/*
 * Stripe から届く支払いの知らせを、データベースの「支払いの状態」（public.billing）に書く部分。
 * Stripe やデータベースとのやりとりは外から渡す（Node のテストでも動かせるように）。
 *
 * 知らせは順番どおりに届くとは限らないため、届いた中身は信用せず、
 * 毎回 Stripe から定期支払い（subscription）の今の状態を取り直して、そのまま書く。
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const HANDLED = [
  'checkout.session.completed',
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
];

const idOf = (v) => (v && typeof v === 'object' ? v.id : v) || null;

/** 期間の終わり（新しい Stripe の版では、明細ごとに持っている） */
export function periodEnd(sub) {
  let sec = sub.current_period_end;
  if (!sec) {
    const ends = ((sub.items && sub.items.data) || []).map((i) => i.current_period_end).filter(Boolean);
    sec = ends.length ? Math.max(...ends) : null;
  }
  return sec ? new Date(sec * 1000).toISOString() : null;
}

/** 定期支払いの今の状態 → billing の列 */
export function billingFromSubscription(sub) {
  return {
    status: sub.status,
    current_period_end: periodEnd(sub),
    stripe_customer_id: idOf(sub.customer),
    stripe_subscription_id: sub.id,
    updated_at: new Date().toISOString(),
  };
}

/**
 * 知らせを1つ処理する。
 * deps:
 *   getSubscription(id) → Stripe の subscription
 *   findUserByCustomer(customerId) → user_id か null
 *   updateBilling(userId, values) → 書いた行数
 * 戻り値：{ ok, action }（ok:false は Stripe に「失敗」と返して、あとで送り直してもらう）
 */
export async function handleEvent(event, deps) {
  if (!HANDLED.includes(event.type)) return { ok: true, action: 'ignored' };
  const obj = event.data && event.data.object;
  if (!obj) return { ok: true, action: 'ignored' };

  if (event.type === 'checkout.session.completed') {
    if (obj.mode !== 'subscription') return { ok: true, action: 'ignored' };
    const userId = obj.client_reference_id;
    // 拡張機能から開いた支払いリンクには、ログインしている人の ID が付いている
    if (!userId || !UUID.test(userId)) return { ok: true, action: 'no-user' };
    const subId = idOf(obj.subscription);
    if (!subId) return { ok: true, action: 'no-subscription' };
    const sub = await deps.getSubscription(subId);
    const n = await deps.updateBilling(userId, billingFromSubscription(sub));
    return n ? { ok: true, action: 'linked' } : { ok: true, action: 'no-user' };
  }

  // customer.subscription.*：お客さん（customer）から、誰の支払いかを探す
  const customerId = idOf(obj.customer);
  const userId = customerId ? await deps.findUserByCustomer(customerId) : null;
  // まだ結び付いていない（checkout.session.completed がこれから届く）なら、何もしない
  if (!userId) return { ok: true, action: 'unknown-customer' };
  const sub = await deps.getSubscription(obj.id);
  await deps.updateBilling(userId, billingFromSubscription(sub));
  return { ok: true, action: 'updated' };
}

/** データベース（Supabase の REST、service_role キー）とのやりとり */
export function restBilling({ url, key, fetch: f }) {
  const doFetch = f || fetch;
  const headers = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
  const base = `${url.replace(/\/+$/, '')}/rest/v1/billing`;
  return {
    async findUserByCustomer(customerId) {
      const res = await doFetch(`${base}?select=user_id&stripe_customer_id=eq.${encodeURIComponent(customerId)}`, { headers });
      if (!res.ok) throw new Error(`billing select ${res.status}`);
      const rows = await res.json();
      return rows.length ? rows[0].user_id : null;
    },
    async updateBilling(userId, values) {
      const res = await doFetch(`${base}?user_id=eq.${encodeURIComponent(userId)}`, {
        method: 'PATCH',
        headers: { ...headers, Prefer: 'return=representation' },
        body: JSON.stringify(values),
      });
      if (!res.ok) throw new Error(`billing update ${res.status}`);
      return (await res.json()).length;
    },
  };
}
