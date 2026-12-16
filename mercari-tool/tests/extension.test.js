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

function mockSupabase(ctx, role, log, maxItems = 300) {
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
      return json(r, 200, [{ library_id: LIB, name: 'マイライブラリ', role, owner_email: 'owner@example.com', owner_name: null, item_count: 2, max_items: maxItems }]);
    if (u.pathname === '/rest/v1/items')
      return json(r, 200, [
        { id: 'i1', library_id: LIB, title: 'ウール ニット セーター グレー', description: '一度だけ着用しました。', category: ['レディース', 'トップス', 'ニット/セーター'], brand: 'UNIQLO', condition: '目立った傷や汚れなし', shipping_payer: '送料込み(出品者負担)', shipping_method: 'らくらくメルカリ便', ship_from: '東京都', days_to_ship: '1~2日で発送', price: 3000, image_paths: [], updated_at: '2026-12-07T00:00:00Z' },
        { id: 'i2', library_id: LIB, title: 'デニム ジャケット', description: '説明', category: [], price: 4500, image_paths: [], manage_no: 'A007' },
      ]);
    if (u.pathname === '/rest/v1/library_members')
      return json(r, 200, [{ user_id: 'u-owner', role: 'owner', created_at: '2026-12-01T00:00:00Z' }, { user_id: 'u-staff', role: 'staff', created_at: '2026-12-05T00:00:00Z' }]);
    if (u.pathname === '/rest/v1/profiles')
      return json(r, 200, [{ id: 'u-owner', email: 'owner@example.com' }, { id: 'u-staff', email: 'staff1@example.com' }]);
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

test('拡張機能を読み込み、ログイン → 商品を選ぶ → 確認画面（スタッフの場合）', async () => {
  const { ctx, id, close } = await launch();
  const log = [];
  try {
    await mockSupabase(ctx, 'staff', log);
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
    assert.match(await p.textContent('#tab-items [data-count]'), /登録した商品：2件 ／ 上限 300件/);
    assert.match(await p.textContent('#tab-items [data-count]'), /あと 298件 登録できます/);
    assert.match(await p.textContent('#account'), /friend@example.com（スタッフ）/);
    assert.equal(await p.locator('#library').isHidden(), true, 'ライブラリは1つなので選ぶ欄は出さない');
    assert.equal(await p.locator('[data-tab=friends]').isHidden(), true, 'スタッフには「スタッフ」タブを出さない');
    assert.equal(await p.locator('#joinCode').count(), 0, '招待コードはない');
    assert.equal(await p.locator('[data-tab=register]').isHidden(), true, 'スタッフには「登録」タブを出さない');

    await p.fill('#search', 'デニム');
    assert.equal(await p.locator('.card').count(), 1);
    await p.fill('#search', '');
    await p.locator('.card', { hasText: 'ウール' }).click();
    await p.waitForSelector('#detail:not([hidden]) #f_title');
    assert.equal(await p.inputValue('#f_title'), 'ウール ニット セーター グレー');
    assert.equal(await p.inputValue('#f_category'), 'レディース > トップス > ニット/セーター');
    assert.equal(await p.inputValue('#f_condition'), '目立った傷や汚れなし');
    assert.match(await p.textContent('#detail'), /そのまま入力できます。変えたいところは自由に直せます/);
    assert.equal(await p.locator('#detail button', { hasText: '変更を保存する' }).count(), 0, 'スタッフには保存ボタンを出さない');
    const fill = p.locator('#detail button', { hasText: '出品画面に入力' });
    assert.equal(await fill.isDisabled(), true, '出品画面を開いていないときは押せない');

    // 定型文を足し、文字数が数えられる
    await p.selectOption('#detail select[aria-label="定型文を説明文に足す"]', { label: '発送について' });
    assert.equal(await p.inputValue('#f_description'), '一度だけ着用しました。\n\n2日以内に発送します。');
    await p.fill('#f_title', 'あ'.repeat(41));
    await p.waitForTimeout(400);
    assert.match(await p.textContent('#detail .issues'), /商品名が41文字です/);
    assert.match(await p.textContent('label[for=f_title] .count.over'), /41／40文字/);
    // スタッフが直した内容は、自分の端末に残る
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

test('持ち主には「登録」「スタッフ」の管理と、保存・削除ボタンが出る', async () => {
  const { ctx, id, close } = await launch();
  const log = [];
  try {
    await mockSupabase(ctx, 'owner', log, 2);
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
    assert.match(await p.textContent('#account'), /（持ち主）/);
    assert.match(await p.getAttribute('#tab-items [data-count]', 'class'), /full/, '上限に達したら目立たせる');
    assert.match(await p.textContent('#tab-items [data-count]'), /上限に達しました/);
    assert.equal(await p.locator('[data-tab=register]').isVisible(), true);
    await p.locator('.card', { hasText: 'デニム' }).click();
    await p.waitForSelector('#detail #f_title');
    assert.equal(await p.locator('#detail button', { hasText: '変更を保存する' }).count(), 1);
    assert.equal(await p.inputValue('#f_manageNo'), 'A007');
    assert.match(await p.textContent('label[for=f_title] .count'), /14／40文字（管理番号を含む）/);
    assert.equal(await p.locator('#detail button', { hasText: 'この商品を削除する' }).count(), 1);
    assert.match(await p.textContent('#detail .issues'), /カテゴリーが入っていません/);
    await p.click('[data-tab=register]');
    assert.equal(await p.locator('#newBlank').count(), 0, '登録はメルカリの出品ページからの読み取りだけ');
    assert.equal(await p.locator('#history').count(), 0, 'コピー出品の履歴は残さない');
    // 「スタッフ」タブ：登録されているスタッフと、足し方・外し方（招待コードはない）
    await p.click('[data-tab=friends]');
    await p.waitForSelector('#members .line');
    assert.match(await p.textContent('#members'), /staff1@example.com/);
    assert.doesNotMatch(await p.textContent('#members'), /owner@example.com/, '持ち主は一覧に出さない');
    assert.match(await p.textContent('#friendCount'), /1人/);
    assert.match(await p.textContent('#tab-friends'), /Add user/);
    assert.equal(await p.locator('#createInvite').count(), 0);
    await p.click('[data-tab=register]');
    // 出品ページを開かずに「読み取る」と、やさしい説明が出る
    await p.click('#readPage');
    await p.waitForSelector('#status.err');
    assert.match(await p.textContent('#status'), /自分の出品ページ/);

    // 前に登録した出品ページを、別の商品に変えてから読み取った：勝手に上書きせず、選んでもらう
    await p.evaluate(() => {
      const old = state.items.find((x) => x.title.startsWith('デニム'));
      chooseReplaceOrNew(FrimaItem.normalize({ title: 'レザー バッグ ブラウン', price: 8000 }), [], '読み取りました。', old);
    });
    assert.match(await p.textContent('#registerForm'), /前にも登録しています/);
    assert.match(await p.textContent('#registerForm'), /前に登録した商品：デニム ジャケット/);
    assert.match(await p.textContent('#registerForm'), /商品名が違います/);
    await p.click('#registerAsNew');
    await p.waitForSelector('#registerForm #f_title');
    assert.equal(await p.inputValue('#registerForm #f_title'), 'レザー バッグ ブラウン');
    assert.equal(await p.inputValue('#registerForm #f_manageNo'), 'A008', '新しく登録するときは、次の管理番号を案として入れる');
    assert.match(await p.textContent('#registerForm'), /前に登録した商品は、そのまま残ります/);
    assert.equal(await p.locator('#registerForm button', { hasText: 'この商品を削除する' }).count(), 0, '新しい登録なので、前の商品を消すボタンは出さない');
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
});


test('まとめて登録：「出品した商品」の一覧から、まだ登録していない商品を順に読み取って登録する', async () => {
  const { ctx, id, close } = await launch();
  const log = [];
  const saved = [];
  try {
    // 先に登録した分だけ応答を変えるため、items だけ別に答える
    await mockSupabase(ctx, 'owner', log, 300);
    const json = (r, status, body) => r.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
    await ctx.route(`${SUPA}/rest/v1/items**`, async (r) => {
      const req = r.request();
      if (req.method() === 'OPTIONS') return r.fallback();
      log.push(`${req.method()} /rest/v1/items`);
      if (req.method() === 'POST') {
        const [row] = JSON.parse(req.postData());
        const out = Object.assign({}, row, { id: `new${saved.length + 1}` });
        saved.push(out);
        return json(r, 201, [out]);
      }
      if (req.method() === 'PATCH') {
        const itemId = new URL(req.url()).searchParams.get('id').replace('eq.', '');
        const s = saved.find((x) => x.id === itemId);
        Object.assign(s, JSON.parse(req.postData()));
        return json(r, 200, [s]);
      }
      // 一覧：m22222222222 は前に登録済み
      return json(r, 200, [
        { id: 'i2', library_id: LIB, title: 'デニム ジャケット', description: '説明', category: [], price: 4500, image_paths: [], manage_no: 'A007', source_url: 'https://jp.mercari.com/item/m22222222222' },
        ...saved,
      ]);
    });
    await ctx.route(`${SUPA}/storage/v1/object/**`, (r) =>
      r.request().method() === 'OPTIONS' ? r.fallback() : (log.push('UPLOAD'), json(r, 200, { Key: 'x' }))
    );
    const listings = fs.readFileSync(path.join(__dirname, 'fixtures/mercari_listings.html'), 'utf8');
    const edit = fs.readFileSync(path.join(__dirname, 'fixtures/mercari_edit.html'), 'utf8');
    const opened = [];
    const mercari = (r) => {
      const u = new URL(r.request().url());
      if (u.pathname.startsWith('/sell/edit/')) opened.push(u.pathname.split('/').pop());
      // m33333333333 は、一覧では分からないが、編集画面を開くと公開停止中
      const paused = edit.replace('data-testid="suspend-button">出品を一時停止する', '>出品を再開する');
      const body = u.pathname.startsWith('/mypage/listings') ? listings
        : u.pathname === '/sell/edit/m33333333333' ? paused
        : u.pathname.startsWith('/sell/edit/') ? edit : '<html><body>ok</body></html>';
      return r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body });
    };
    await ctx.route('https://jp.mercari.com/**', mercari);
    // 拡張機能が開いたタブにも、にせのメルカリを出す
    // （テストの仕組みの都合で、新しいタブの最初の読み込みには間に合わないことがあるので、読み込み直す）
    ctx.on('page', async (pg) => {
      try {
        await pg.route('https://jp.mercari.com/**', mercari);
        await pg.waitForLoadState('domcontentloaded');
        if (pg.url().startsWith('chrome-error:')) await pg.reload();
      } catch {}
    });

    const p = await ctx.newPage();
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    p.on('dialog', (d) => d.accept());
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
    const shop = await ctx.newPage();
    await shop.goto('https://jp.mercari.com/mypage/listings');
    await shop.bringToFront();
    await p.evaluate(() => document.querySelector('[data-tab=register]').click());
    await p.evaluate(() => document.getElementById('bulkRegister').click());
    await p.waitForFunction(() => /まとめて登録：\d+件 登録しました/.test(document.getElementById('bulkLog').textContent), null, { timeout: 120000 });

    assert.deepEqual(opened.sort(), ['m11111111111', 'm33333333333'], '登録済みの商品・一覧で公開停止中の商品は開かない');
    assert.equal(saved.length, 1, '編集画面で公開停止中と分かった商品も登録しない');
    assert.deepEqual(saved.map((x) => x.manage_no), ['A008'], '管理番号を続きから付ける');
    assert.deepEqual(saved.map((x) => x.source_url), ['https://jp.mercari.com/item/m11111111111']);
    assert.ok(saved.every((x) => x.title && x.image_paths.length > 0), '商品名と写真も入る');
    assert.ok(log.includes('UPLOAD'));
    assert.equal(ctx.pages().filter((x) => /sell\/edit/.test(x.url())).length, 0, '読み取りに使ったタブは閉じる');
    assert.match(await p.textContent('#bulkLog'), /1件 登録しました/);
    assert.match(await p.textContent('#bulkLog'), /公開停止中の3件は登録しませんでした/);
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
});
