// 画面に関係しない部品のテスト（出品データの形・メルカリの決まり・設定・目印の上書き）
const { test } = require('node:test');
const assert = require('node:assert/strict');
const I = require('../extension/src/core/item.js');
const M = require('../extension/src/platforms/mercari/adapter.js');
const Shops = require('../extension/src/platforms/shops/adapter.js');
const S = require('../extension/src/ui/settings.js');
const Fields = require('../extension/src/platforms/mercari/fields.js');
const Img = require('../extension/src/core/images.js');

test('出品データの形：価格・カテゴリー・空の値をそろえる', () => {
  assert.equal(I.toPrice('¥3,000'), 3000);
  assert.equal(I.toPrice('３０００円'), 3000);
  assert.equal(I.toPrice('3千円'), null);
  assert.equal(I.toPrice(''), null);
  assert.deepEqual(I.toCategory('レディース > トップス ＞ ニット/セーター'), ['レディース', 'トップス', 'ニット/セーター'], '「/」を含むカテゴリー名は分けない');
  assert.deepEqual(I.toCategory(['レディース', ' トップス ', '']), ['レディース', 'トップス']);
  const it = I.normalize({ title: '  ニット ', price: '3000', shipping_payer: '送料込み(出品者負担)', image_paths: ['a', 'b'] });
  assert.equal(it.title, 'ニット');
  assert.equal(it.price, 3000);
  assert.equal(it.shippingPayer, '送料込み(出品者負担)');
  assert.deepEqual(it.imagePaths, ['a', 'b']);
  assert.equal(it.platform, 'mercari');
});

test('データベースの行との行き来で値が変わらない', () => {
  const it = I.normalize({ title: 'ニット', description: '説明\r\n2行目', category: ['レディース', 'トップス'], price: 3000, condition: '未使用に近い', daysToShip: '1~2日で発送' });
  const row = I.toRow(it);
  assert.equal(row.days_to_ship, '1~2日で発送');
  assert.equal(row.description, '説明\n2行目');
  assert.equal(row.id, undefined, 'id は行に入れない');
  const back = I.fromRow(Object.assign({ id: 'x', library_id: 'L' }, row));
  assert.equal(back.id, 'x');
  assert.equal(back.libraryId, 'L');
  for (const k of ['title', 'description', 'price', 'condition', 'daysToShip']) assert.deepEqual(back[k], it[k], k);
  assert.deepEqual(back.category, it.category);
});

test('まとめてコピー・定型文・検索', () => {
  const it = I.normalize({ title: 'ニット', description: '説明', category: ['レディース', 'トップス'], price: 3000 });
  const text = I.copyText(it, M.FIELDS);
  assert.match(text, /【商品名】\nニット/);
  assert.match(text, /【カテゴリー】\nレディース > トップス/);
  assert.match(text, /【販売価格】\n3000/);
  assert.doesNotMatch(text, /ブランド/, '空の項目は出さない');
  assert.equal(I.appendTemplate('説明', '発送は2日以内です'), '説明\n\n発送は2日以内です');
  assert.equal(I.appendTemplate('説明\n\n発送は2日以内です', '発送は2日以内です'), '説明\n\n発送は2日以内です', '同じ文は2回足さない');
  assert.equal(I.appendTemplate('', '定型'), '定型');
  assert.equal(I.matches({ title: 'ウール ニット', brand: 'ＵＮＩＱＬＯ', category: [] }, 'uniqlo ニット'), true);
  assert.equal(I.matches({ title: 'ウール ニット', category: [] }, 'コート'), false);
});

test('メルカリのページの見分け方（編集画面・ほかのサイトは対象外）', () => {
  assert.equal(M.isSellPage('https://jp.mercari.com/sell/create'), true);
  assert.equal(M.isSellPage('https://jp.mercari.com/sell/draft/abc123'), true);
  assert.equal(M.isSellPage('https://jp.mercari.com/sell/edit/m12345678901'), false);
  assert.equal(M.isSellPage('http://jp.mercari.com/sell/create'), false);
  assert.equal(M.isSellPage('https://jp.mercari.com.evil.example/sell/create'), false);
  assert.equal(M.isItemPage('https://jp.mercari.com/item/m12345678901'), true);
  assert.equal(M.isItemPage('https://jp.mercari.com/item/m12345678901?source=x'), true);
  assert.equal(M.isItemPage('https://jp.mercari.com/shops/product/abc'), false);
  assert.equal(M.isEditPage('https://jp.mercari.com/sell/edit/m57551859211'), true);
  assert.equal(M.isEditPage('https://jp.mercari.com/sell/create'), false);
  assert.equal(M.choicePageOf('https://jp.mercari.com/sell/conditions'), 'condition');
  assert.equal(M.choicePageOf('https://jp.mercari.com/sell/categories'), 'category');
  assert.equal(M.choicePageOf('https://jp.mercari.com/sell/categories?category_id=5'), 'category');
  assert.equal(M.choicePageOf('https://jp.mercari.com/sell/create'), '');
  assert.equal(M.itemUrlOf('https://jp.mercari.com/sell/edit/m57551859211'), 'https://jp.mercari.com/item/m57551859211');
  assert.equal(M.itemUrlOf('https://jp.mercari.com/item/m57551859211?ref=x'), 'https://jp.mercari.com/item/m57551859211', '編集画面と商品ページで同じ商品は同じURL');
  assert.equal(M.itemUrlOf('https://jp.mercari.com/sell/create'), '');
  assert.equal(Shops.enabled, false, 'Shops は準備中');
  assert.equal(Shops.isSellPage('https://jp.mercari.com/sell/create'), false);
});

test('出品前チェック：文字数・価格・手元にない商品の言葉', () => {
  const base = I.normalize({ title: 'ニット', description: '説明', price: 3000, condition: '未使用に近い', category: ['レディース'] });
  assert.deepEqual(M.check(base, { imageCount: 3 }), []);
  const levels = (x, o) => M.check(I.normalize(x), o || { imageCount: 1 }).map((i) => `${i.level}:${i.field}`);
  assert.deepEqual(levels(Object.assign({}, base, { title: 'あ'.repeat(41) })), ['error:title']);
  assert.deepEqual(levels(Object.assign({}, base, { title: '🧶'.repeat(40) })), [], '絵文字も1文字に数える');
  assert.deepEqual(levels(Object.assign({}, base, { price: 299 })), ['error:price']);
  assert.deepEqual(levels(Object.assign({}, base, { price: null })), ['error:price']);
  assert.deepEqual(levels(Object.assign({}, base, { description: '' })), ['error:description']);
  assert.deepEqual(levels(Object.assign({}, base, { description: '海外からお取り寄せになります' })), ['warning:description']);
  assert.deepEqual(levels(Object.assign({}, base, { condition: '' , category: [] })), ['warning:condition', 'warning:category']);
  assert.deepEqual(levels(base, { imageCount: 0 }), ['warning:images']);
});

test('設定：接続先 URL の形、目印の上書き', async () => {
  assert.equal(S.cleanUrl('https://abc.supabase.co/'), 'https://abc.supabase.co');
  assert.equal(S.cleanUrl('http://localhost:54321'), 'http://localhost:54321');
  assert.equal(S.cleanUrl('http://abc.supabase.co'), null, 'https 以外は使わない');
  assert.equal(S.cleanUrl('javascript:alert(1)'), null);
  assert.equal(S.cleanUrl(''), '');
  assert.equal(S.parseOverrides(''), null);
  assert.deepEqual(S.parseOverrides('{"sell":{}}'), { sell: {} });
  assert.throws(() => S.parseOverrides('[1]'));
  assert.throws(() => S.parseOverrides('{壊れた'));

  const mem = new Map();
  const storage = { get: async (k) => mem.get(k), set: async (k, v) => mem.set(k, v), remove: async (k) => mem.delete(k) };
  const st = S.createSettings({ storage, config: { supabaseUrl: 'https://cfg.supabase.co', supabaseAnonKey: 'cfgkey' } });
  assert.deepEqual(await st.connection(), { url: 'https://cfg.supabase.co', anonKey: 'cfgkey' }, 'はじめは config.js の値');
  await st.save({ supabaseUrl: 'https://mine.supabase.co', supabaseAnonKey: 'minekey' });
  assert.deepEqual(await st.connection(), { url: 'https://mine.supabase.co', anonKey: 'minekey' }, '設定画面の値を優先');
  await st.save({ fieldOverrides: '{壊れた' });
  assert.equal(await st.overrides(), null, '壊れた上書きは使わない');
});

test('目印の上書きは、入っている項目だけ置き換える', () => {
  const merged = Fields.merge(Fields.FIELDS, { sell: { title: { selectors: ['#new'] } } });
  assert.deepEqual(merged.sell.title.selectors, ['#new']);
  assert.deepEqual(merged.sell.title.headings, ['商品名'], '見出しは元のまま');
  assert.deepEqual(merged.sell.price, Fields.FIELDS.sell.price);
  assert.deepEqual(Fields.FIELDS.sell.title.selectors, ['input[name="name"]', '[data-testid="input-name"] input'], '元のデータは変えない');
  assert.equal(Fields.merge(Fields.FIELDS, null), Fields.FIELDS);
});

test('写真：縮める大きさ（拡大しない）とファイル名', () => {
  assert.deepEqual(Img.fitSize(4000, 3000, 1280), { w: 1280, h: 960 });
  assert.deepEqual(Img.fitSize(800, 600, 1280), { w: 800, h: 600 });
  assert.equal(Img.fileName('abc-123', 0), 'abc-123_01.jpg');
  assert.equal(Img.fileName('../悪い', 9), 'item_10.jpg');
  assert.equal(Img.bytesToBase64(new Uint8Array([104, 105])), 'aGk=');
});

test('月額：画面に出す状態', () => {
  const B = require('../extension/src/core/billing.js');
  const now = Date.parse('2026-12-07T12:00:00Z');
  const at = (d) => new Date(now + d * 86400000).toISOString();
  const base = { server_now: new Date(now).toISOString(), current_period_end: null };
  let d = B.describe({ ...base, has_access: true, status: 'none', trial_ends_at: at(3) });
  assert.equal(d.kind, 'trial');
  assert.match(d.label, /あと3日/);
  assert.equal(d.canManage, false);
  d = B.describe({ ...base, has_access: true, status: 'none', trial_ends_at: at(0.1) });
  assert.match(d.label, /あと1日/);
  d = B.describe({ ...base, has_access: true, status: 'active', trial_ends_at: at(-5), current_period_end: at(20) });
  assert.equal(d.kind, 'paid');
  assert.match(d.label, /ご利用中（次の更新：/);
  assert.equal(d.canManage, true);
  assert.equal(B.describe({ ...base, has_access: true, status: 'free', trial_ends_at: at(-5) }).kind, 'free');
  d = B.describe({ ...base, has_access: false, status: 'none', trial_ends_at: at(-1) });
  assert.equal(d.ok, false);
  assert.match(d.label, /無料お試し（3日間）が終わりました/);
  d = B.describe({ ...base, has_access: false, status: 'past_due', trial_ends_at: at(-9) });
  assert.equal(d.kind, 'failed');
  assert.equal(d.canManage, true);
  d = B.describe({ ...base, has_access: false, status: 'canceled', trial_ends_at: at(-9) });
  assert.match(d.label, /ご利用期間が終わっています/);
  // サーバーの判定（has_access）がいちばん：端末の時計がずれていても、使えないものは使えない
  assert.equal(B.describe({ ...base, has_access: false, status: 'none', trial_ends_at: at(2) }).ok, false);
});

test('月額：支払いリンクに本人の ID を付ける', () => {
  const B = require('../extension/src/core/billing.js');
  const s = { userId: '00000000-0000-0000-0000-00000000000a', email: 'a+b@example.com' };
  const u = new URL(B.paymentUrl('https://buy.stripe.com/test_abc', s));
  assert.equal(u.searchParams.get('client_reference_id'), s.userId);
  assert.equal(u.searchParams.get('prefilled_email'), 'a+b@example.com');
  assert.equal(B.paymentUrl('', s), '', '未設定なら空');
  assert.equal(B.paymentUrl('http://example.com', s), '', 'https 以外は使わない');
  assert.equal(new URL(B.portalUrl('https://billing.stripe.com/p/login/x', s)).searchParams.get('prefilled_email'), s.email);
});
