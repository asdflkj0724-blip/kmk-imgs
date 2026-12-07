// 拡張機能を本物の Chromium に読み込んで、画面を通しで動かす（Supabase はにせの応答）
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

const EXT = path.join(__dirname, '../extension');
const SUPA = 'https://test-project.supabase.co';
const LIB = '11111111-1111-1111-1111-111111111111';

function mockSupabase(ctx, role, log, billing) {
  const json = (r, status, body) => r.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
  return ctx.route(`${SUPA}/**`, async (r) => {
    const req = r.request();
    const u = new URL(req.url());
    log.push(`${req.method()} ${u.pathname}`);
    if (req.method() === 'OPTIONS')
      return r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    if (u.pathname === '/auth/v1/otp') return json(r, 200, {});
    if (u.pathname === '/auth/v1/verify')
      return json(r, 200, { access_token: 'A', refresh_token: 'R', expires_in: 3600, user: { id: 'u-friend', email: 'friend@example.com' } });
    if (u.pathname === '/rest/v1/rpc/my_libraries')
      return json(r, 200, [{ library_id: LIB, name: 'マイライブラリ', role, owner_email: 'owner@example.com', owner_name: null }]);
    if (u.pathname === '/rest/v1/items')
      return json(r, 200, [
        { id: 'i1', library_id: LIB, title: 'ウール ニット セーター グレー', description: '一度だけ着用しました。', category: ['レディース', 'トップス', 'ニット/セーター'], brand: 'UNIQLO', condition: '目立った傷や汚れなし', shipping_payer: '送料込み(出品者負担)', shipping_method: 'らくらくメルカリ便', ship_from: '東京都', days_to_ship: '1~2日で発送', price: 3000, image_paths: [], updated_at: '2026-12-07T00:00:00Z' },
        { id: 'i2', library_id: LIB, title: 'デニム ジャケット', description: '説明', category: [], price: 4500, image_paths: [] },
      ]);
    if (u.pathname === '/rest/v1/rpc/my_access' && billing) return json(r, 200, [billing.access]);
    if (u.pathname === '/rest/v1/templates') return json(r, 200, [{ id: 't1', name: '発送について', body: '2日以内に発送します。' }]);
    return json(r, 404, { message: 'not mocked' });
  });
}

async function launch() {
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ext-profile-'));
  const ctx = await chromium.launchPersistentContext(userDir, {
    headless: true,
    channel: 'chromium', // 拡張機能を読み込めるのは通常版のヘッドレス
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
  });
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent('serviceworker', { timeout: 10000 });
  const id = new URL(sw.url()).host;
  return { ctx, id, close: async () => (await ctx.close(), fs.rmSync(userDir, { recursive: true, force: true })) };
}

test('manifest：メルカリの画面に勝手に入り込まない・必要な許可だけ', () => {
  const m = JSON.parse(fs.readFileSync(path.join(EXT, 'manifest.json'), 'utf8'));
  assert.equal(m.manifest_version, 3);
  assert.equal(m.content_scripts, undefined, 'ページに常に入り込む仕組みは使わない（ボタンを押したときだけ）');
  assert.deepEqual(m.host_permissions, ['https://jp.mercari.com/*', 'https://static.mercdn.net/*']);
  assert.ok(!JSON.stringify(m).includes('<all_urls>'));
  assert.equal(m.side_panel.default_path, 'sidepanel.html');
  // ページの中で動く部分は、ボタンを押さない（押すのは、ラジオボタンの選択の1か所だけ）
  const pageJs = fs.readFileSync(path.join(EXT, 'src/platforms/mercari/page.js'), 'utf8');
  const tools = fs.readFileSync(path.join(EXT, 'src/core/form-tools.js'), 'utf8');
  assert.equal((pageJs.match(/\.click\(|\.submit\(|requestSubmit/g) || []).length, 0);
  assert.deepEqual(tools.match(/\w+\.click\(\)/g), ['r.click()']);
});

test('拡張機能を読み込み、ログイン → 商品を選ぶ → 確認画面（友達の場合）', async () => {
  const { ctx, id, close } = await launch();
  const log = [];
  try {
    await mockSupabase(ctx, 'friend', log);
    const errors = [];
    const opt = await ctx.newPage();
    opt.on('pageerror', (e) => errors.push('options: ' + e.message));
    await opt.goto(`chrome-extension://${id}/options.html`);
    await opt.fill('#url', SUPA + '/');
    await opt.fill('#key', 'eyJhbGciOiJIUzI1NiJ9.test-anon-key');
    await opt.click('#save');
    await opt.waitForSelector('#status.ok');
    assert.match(await opt.textContent('#redirect'), new RegExp(`^https://${id}\\.chromiumapp\\.org/$`));

    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push('sidepanel: ' + e.message));
    await p.setViewportSize({ width: 380, height: 900 });
    await p.goto(`chrome-extension://${id}/sidepanel.html`);
    await p.waitForSelector('#login:not([hidden])');
    assert.match(await p.textContent('#platforms'), /メルカリShops（準備中）/);
    assert.match(await p.textContent('#aiOff'), /AI出品サポート」は\s*オフにしてください/);
    assert.equal(await p.locator('#aiOff').isVisible(), true, 'AI をオフにするお願いを、いちばん上に大きく出す');
    await p.fill('#email', 'friend@example.com');
    await p.click('#sendCode');
    await p.waitForSelector('#codeBox:not([hidden])');
    await p.fill('#code', '123456');
    await p.click('#verify');
    await p.waitForSelector('#main:not([hidden]) .card');
    assert.equal(await p.locator('.card').count(), 2);
    assert.match(await p.textContent('#library'), /owner@example.com さんのライブラリ/);
    assert.equal(await p.locator('[data-tab=register]').isHidden(), true, '友達には「登録」タブを出さない');

    await p.fill('#search', 'デニム');
    assert.equal(await p.locator('.card').count(), 1);
    await p.fill('#search', '');
    await p.locator('.card', { hasText: 'ウール' }).click();
    await p.waitForSelector('#detail:not([hidden]) #f_title');
    assert.equal(await p.inputValue('#f_title'), 'ウール ニット セーター グレー');
    assert.equal(await p.inputValue('#f_category'), 'レディース > トップス > ニット/セーター');
    assert.equal(await p.inputValue('#f_condition'), '目立った傷や汚れなし');
    assert.match(await p.textContent('#detail'), /そのまま入力できます。変えたいところは自由に直せます/);
    assert.equal(await p.locator('#detail button', { hasText: '変更を保存する' }).count(), 0, '友達には保存ボタンを出さない');
    const fill = p.locator('#detail button', { hasText: '出品画面に入力' });
    assert.equal(await fill.isDisabled(), true, '出品画面を開いていないときは押せない');

    // 定型文を足し、文字数が数えられる
    await p.selectOption('#detail select[aria-label="定型文を説明文に足す"]', { label: '発送について' });
    assert.equal(await p.inputValue('#f_description'), '一度だけ着用しました。\n\n2日以内に発送します。');
    await p.fill('#f_title', 'あ'.repeat(41));
    await p.waitForTimeout(400);
    assert.match(await p.textContent('#detail .issues'), /商品名が41文字です/);
    assert.match(await p.textContent('label[for=f_title] .count.over'), /41／40文字/);
    // 友達が直した内容は、自分の端末に残る
    await p.click('#detail .back');
    await p.locator('.card', { hasText: 'ウール' }).click();
    await p.waitForSelector('#detail:not([hidden]) #f_title');
    assert.equal(await p.inputValue('#f_title'), 'あ'.repeat(41));
    assert.match(await p.textContent('#detail'), /前回あなたが直した内容を開きました/);
    await p.screenshot({ path: path.join(os.tmpdir(), 'frima-sidepanel.png'), fullPage: true });
    assert.deepEqual(errors, []);
    assert.ok(log.includes('POST /auth/v1/verify'));
  } finally {
    await close();
  }
});

test('持ち主には「登録」「友達」の管理と、保存・削除ボタンが出る', async () => {
  const { ctx, id, close } = await launch();
  const log = [];
  try {
    await mockSupabase(ctx, 'owner', log);
    const p = await ctx.newPage();
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(`chrome-extension://${id}/options.html`);
    await p.evaluate(
      ([url]) => chrome.storage.local.set({
        settings: { supabaseUrl: url, supabaseAnonKey: 'eyJhbGciOiJIUzI1NiJ9.test-anon-key', platform: 'mercari' },
        session: { accessToken: 'A', refreshToken: 'R', expiresAt: Math.floor(Date.now() / 1000) + 3600, userId: 'u-owner', email: 'owner@example.com' },
      }),
      [SUPA]
    );
    await p.goto(`chrome-extension://${id}/sidepanel.html`);
    await p.waitForSelector('#main:not([hidden]) .card');
    assert.match(await p.textContent('#library'), /マイライブラリ（自分）/);
    assert.equal(await p.locator('[data-tab=register]').isVisible(), true);
    await p.locator('.card', { hasText: 'デニム' }).click();
    await p.waitForSelector('#detail #f_title');
    assert.equal(await p.locator('#detail button', { hasText: '変更を保存する' }).count(), 1);
    assert.equal(await p.locator('#detail button', { hasText: 'この商品を削除する' }).count(), 1);
    assert.match(await p.textContent('#detail .issues'), /カテゴリーが入っていません/);
    await p.click('[data-tab=register]');
    assert.equal(await p.locator('#newBlank').count(), 0, '登録はメルカリの出品ページからの読み取りだけ');
    assert.equal(await p.locator('#history').count(), 0, 'コピー出品の履歴は残さない');
    // 出品ページを開かずに「読み取る」と、やさしい説明が出る
    await p.click('#readPage');
    await p.waitForSelector('#status.err');
    assert.match(await p.textContent('#status'), /自分の出品ページ/);
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
});

const daysFromNow = (d) => new Date(Date.now() + d * 86400000).toISOString();

async function openLoggedIn(ctx, id, errors) {
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(`chrome-extension://${id}/options.html`);
  await p.evaluate(
    ([url]) => chrome.storage.local.set({
      settings: { supabaseUrl: url, supabaseAnonKey: 'eyJhbGciOiJIUzI1NiJ9.test-anon-key', platform: 'mercari' },
      session: { accessToken: 'A', refreshToken: 'R', expiresAt: Math.floor(Date.now() / 1000) + 3600, userId: '00000000-0000-0000-0000-00000000000a', email: 'friend@example.com' },
    }),
    [SUPA]
  );
  await p.goto(`chrome-extension://${id}/sidepanel.html`);
  return p;
}

test('月額：お試し中は使えて、残りの日数が出る', async () => {
  const { ctx, id, close } = await launch();
  const log = [];
  try {
    const billing = { access: { has_access: true, status: 'none', trial_ends_at: daysFromNow(2.5), current_period_end: null, server_now: new Date().toISOString() } };
    await mockSupabase(ctx, 'friend', log, billing);
    const errors = [];
    const p = await openLoggedIn(ctx, id, errors);
    await p.waitForSelector('#main:not([hidden]) .card');
    assert.match(await p.textContent('#planLabel'), /無料お試し中：あと3日/);
    assert.equal(await p.locator('#paywall').isHidden(), true);
    assert.equal(await p.locator('#planPay').isHidden(), true, '支払いリンクが未設定なら出さない');
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
});

test('月額：期間が終わると支払い画面だけになり、払うとまた使える', async () => {
  const { ctx, id, close } = await launch();
  const log = [];
  try {
    const billing = { access: { has_access: false, status: 'none', trial_ends_at: daysFromNow(-1), current_period_end: null, server_now: new Date().toISOString() } };
    await mockSupabase(ctx, 'friend', log, billing);
    const errors = [];
    const p = await openLoggedIn(ctx, id, errors);
    await p.waitForSelector('#paywall:not([hidden])');
    assert.match(await p.textContent('#paywallTitle'), /無料お試し（3日間）が終わりました/);
    assert.equal(await p.locator('#workspace').isHidden(), true, '商品の一覧は出さない');
    assert.equal(await p.locator('#pay').isDisabled(), true, '支払いリンクが未設定なら押せない');
    assert.ok(!log.includes('GET /rest/v1/items'), '使えない間は商品を読みに行かない');

    // 作者が支払いリンクを設定した版：本人の ID とメールを付けて開く
    await p.evaluate(() => {
      FrimaConfig.paymentLinkUrl = 'https://buy.stripe.com/test_abc';
      FrimaConfig.customerPortalUrl = 'https://billing.stripe.com/p/login/test_xyz';
    });
    await p.click('#recheck');
    await p.waitForSelector('#status.err');
    assert.equal(await p.locator('#pay').isDisabled(), false);
    await ctx.route('https://buy.stripe.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: 'stripe' }));
    const [tab] = await Promise.all([ctx.waitForEvent('page'), p.click('#pay')]);
    await tab.waitForURL(/buy\.stripe\.com/);
    const u = new URL(tab.url());
    assert.equal(u.origin + u.pathname, 'https://buy.stripe.com/test_abc');
    assert.equal(u.searchParams.get('client_reference_id'), '00000000-0000-0000-0000-00000000000a');
    assert.equal(u.searchParams.get('prefilled_email'), 'friend@example.com');
    await tab.close();

    // 支払いが済んだ（Stripe の知らせでデータベースが書き換わった）
    billing.access = { has_access: true, status: 'active', trial_ends_at: daysFromNow(-1), current_period_end: daysFromNow(30), server_now: new Date().toISOString() };
    await p.click('#recheck');
    await p.waitForSelector('#workspace:not([hidden]) .card');
    assert.equal(await p.locator('#paywall').isHidden(), true);
    assert.match(await p.textContent('#planLabel'), /ご利用中（次の更新：/);
    assert.equal(await p.locator('#planManage').isVisible(), true, '支払いの管理・解約に進める');
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
});
