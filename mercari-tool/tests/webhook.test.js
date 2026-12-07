// Stripe の知らせ → 支払いの状態（supabase/functions/stripe-webhook/handler.mjs）
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, '../supabase/functions/stripe-webhook/handler.mjs')).href);
const USER = '00000000-0000-0000-0000-00000000000a';

function fakeDeps(subs, users = {}) {
  const writes = [];
  return {
    writes,
    getSubscription: async (id) => {
      if (!subs[id]) throw new Error('no sub ' + id);
      return subs[id];
    },
    findUserByCustomer: async (c) => users[c] || null,
    updateBilling: async (userId, values) => { writes.push({ userId, values }); return 1; },
  };
}

test('支払いが終わったら、拡張機能から渡した本人に結び付ける', async () => {
  const { handleEvent } = await load();
  const deps = fakeDeps({ sub_1: { id: 'sub_1', status: 'active', customer: 'cus_1', current_period_end: 1800000000 } });
  const r = await handleEvent({
    type: 'checkout.session.completed',
    data: { object: { mode: 'subscription', client_reference_id: USER, customer: 'cus_1', subscription: 'sub_1' } },
  }, deps);
  assert.equal(r.action, 'linked');
  assert.equal(deps.writes.length, 1);
  assert.equal(deps.writes[0].userId, USER);
  assert.equal(deps.writes[0].values.status, 'active');
  assert.equal(deps.writes[0].values.stripe_customer_id, 'cus_1');
  assert.equal(deps.writes[0].values.stripe_subscription_id, 'sub_1');
  assert.equal(deps.writes[0].values.current_period_end, new Date(1800000000 * 1000).toISOString());
});

test('本人の ID がない・形が違う支払いは、誰にも結び付けない', async () => {
  const { handleEvent } = await load();
  const deps = fakeDeps({ sub_1: { id: 'sub_1', status: 'active', customer: 'cus_1' } });
  for (const ref of [null, 'abc', "x' or 1=1"]) {
    const r = await handleEvent({
      type: 'checkout.session.completed',
      data: { object: { mode: 'subscription', client_reference_id: ref, customer: 'cus_1', subscription: 'sub_1' } },
    }, deps);
    assert.equal(r.action, 'no-user');
  }
  const once = await handleEvent({
    type: 'checkout.session.completed',
    data: { object: { mode: 'payment', client_reference_id: USER } },
  }, deps);
  assert.equal(once.action, 'ignored');
  assert.equal(deps.writes.length, 0);
});

test('更新・解約の知らせは、届いた中身ではなく Stripe の今の状態を書く（順番の入れ替わりに強い）', async () => {
  const { handleEvent } = await load();
  const now = { id: 'sub_1', status: 'canceled', customer: 'cus_1', items: { data: [{ current_period_end: 1800000000 }] } };
  const deps = fakeDeps({ sub_1: now }, { cus_1: USER });
  // 古い「active」の知らせが、解約のあとに届いた
  const r = await handleEvent({
    type: 'customer.subscription.updated',
    data: { object: { id: 'sub_1', status: 'active', customer: 'cus_1' } },
  }, deps);
  assert.equal(r.action, 'updated');
  assert.equal(deps.writes[0].values.status, 'canceled');
  assert.equal(deps.writes[0].values.current_period_end, new Date(1800000000 * 1000).toISOString(), '明細の期間の終わりを使う');
});

test('まだ結び付いていないお客さん・関係ない知らせは何もしない', async () => {
  const { handleEvent } = await load();
  const deps = fakeDeps({ sub_1: { id: 'sub_1', status: 'active', customer: 'cus_x' } });
  assert.equal((await handleEvent({ type: 'customer.subscription.created', data: { object: { id: 'sub_1', customer: 'cus_x' } } }, deps)).action, 'unknown-customer');
  assert.equal((await handleEvent({ type: 'invoice.paid', data: { object: {} } }, deps)).action, 'ignored');
  assert.equal(deps.writes.length, 0);
});

test('データベースへの書き込み（service_role の REST）', async () => {
  const { restBilling } = await load();
  const calls = [];
  const fetch = async (url, init = {}) => {
    calls.push({ url, init });
    const body = init.method === 'PATCH' ? [{ user_id: USER }] : [{ user_id: USER }];
    return { ok: true, status: 200, json: async () => body };
  };
  const db = restBilling({ url: 'https://p.supabase.co/', key: 'srv', fetch });
  assert.equal(await db.findUserByCustomer('cus_1'), USER);
  assert.match(calls[0].url, /\/rest\/v1\/billing\?select=user_id&stripe_customer_id=eq\.cus_1$/);
  assert.equal(calls[0].init.headers.Authorization, 'Bearer srv');
  assert.equal(await db.updateBilling(USER, { status: 'active' }), 1);
  assert.equal(calls[1].init.method, 'PATCH');
  assert.match(calls[1].url, new RegExp(`user_id=eq\\.${USER}$`));
  assert.deepEqual(JSON.parse(calls[1].init.body), { status: 'active' });

  const bad = restBilling({ url: 'https://p.supabase.co', key: 'srv', fetch: async () => ({ ok: false, status: 401 }) });
  await assert.rejects(bad.updateBilling(USER, {}), /401/);
});
