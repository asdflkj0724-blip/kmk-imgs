// メルカリのページの中で動く部分のテスト（手で再現した見本ページを、本物の Chromium で開いて確かめる）
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const EXT = path.join(__dirname, '../extension');
const PAGE_FILES = require('../extension/src/platforms/mercari/adapter.js').pageFiles;
let browser;

before(async () => {
  browser = await chromium.launch();
});
after(async () => {
  await browser.close();
});

async function open(fixture, url) {
  const page = await browser.newPage();
  await page.route(url, (r) => r.fulfill({ contentType: 'text/html; charset=utf-8', body: fs.readFileSync(path.join(__dirname, 'fixtures', fixture), 'utf8') }));
  await page.route(/static\.mercdn\.net|example\.com/, (r) => r.fulfill({ status: 404, body: '' }));
  await page.goto(url);
  for (const f of PAGE_FILES) await page.addScriptTag({ content: fs.readFileSync(path.join(EXT, f), 'utf8') });
  return page;
}

test('自分の出品ページを読む：内容・カテゴリー・写真（大きい写真のURL・順番どおり・ほかの画像は除く）', async () => {
  const page = await open('mercari_item_own.html', 'https://jp.mercari.com/item/m12345678901?ref=x');
  const r = await page.evaluate(() => FrimaMercariPage.readItem(document));
  assert.equal(r.isOwn, true);
  assert.equal(r.item.title, 'ウール ニット セーター グレー');
  assert.equal(r.item.description, '一度だけ着用しました。\n毛玉はありません。');
  assert.equal(String(r.item.price), '3000');
  assert.equal(r.item.brand, 'UNIQLO');
  assert.deepEqual(r.item.category, ['レディース', 'トップス', 'ニット/セーター']);
  assert.equal(r.item.condition, '目立った傷や汚れなし');
  assert.equal(r.item.shippingPayer, '送料込み(出品者負担)');
  assert.equal(r.item.shippingMethod, 'らくらくメルカリ便');
  assert.equal(r.item.shipFrom, '東京都');
  assert.equal(r.item.daysToShip, '1~2日で発送');
  assert.equal(r.item.sourceUrl, 'https://jp.mercari.com/item/m12345678901');
  assert.deepEqual(r.images, [
    'https://static.mercdn.net/item/detail/orig/photos/m12345678901_1.jpg',
    'https://static.mercdn.net/item/detail/orig/photos/m12345678901_2.jpg',
  ]);
  await page.close();
});

test('JSON-LD がないページでも、画面の文字から読める', async () => {
  const html = fs.readFileSync(path.join(__dirname, 'fixtures/mercari_item_own.html'), 'utf8').replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/, '');
  const page = await browser.newPage();
  await page.route('https://jp.mercari.com/**', (r) => r.fulfill({ contentType: 'text/html; charset=utf-8', body: html }));
  await page.route(/static\.mercdn\.net|example\.com/, (r) => r.fulfill({ status: 404, body: '' }));
  await page.goto('https://jp.mercari.com/item/m12345678901');
  for (const f of PAGE_FILES) await page.addScriptTag({ content: fs.readFileSync(path.join(EXT, f), 'utf8') });
  const r = await page.evaluate(() => FrimaMercariPage.readItem(document));
  assert.equal(r.item.title, 'ウール ニット セーター グレー');
  assert.equal(r.item.description, '一度だけ着用しました。\n毛玉はありません。');
  assert.equal(r.item.price, '¥3,000');
  assert.equal(r.item.brand, 'UNIQLO');
  assert.equal(r.images.length, 2);
  await page.close();
});

test('本物の編集画面から読む：入力欄・選んだ項目・写真（参考ツールの部品とは混ざらない）', async () => {
  const page = await open('mercari_edit.html', 'https://jp.mercari.com/sell/edit/m57551859211');
  const r = await page.evaluate(() => FrimaMercariPage.readEditForm(document));
  assert.equal(r.isOwn, true);
  assert.equal(r.item.title, 'テスト用の商品名 サンプル 学習参考書 最新版');
  assert.equal(r.item.description, 'テスト用の説明文です。\n\n実際の出品の文章は、公開する見本に入れないよう置き換えています。');
  assert.equal(r.item.price, '3980');
  assert.deepEqual(r.item.category, ['本・雑誌・漫画', '本', '語学・辞書・学習参考書']);
  assert.equal(r.item.condition, '新品、未使用');
  assert.equal(r.item.shippingMethod, 'らくらくメルカリ便');
  assert.equal(r.item.shippingPayer, '送料込み(出品者負担)');
  assert.equal(r.item.shipFrom, '沖縄県');
  assert.equal(r.item.daysToShip, '1~2日で発送');
  assert.equal(r.item.brand, '', 'この商品（本）にはブランドの欄がない');
  assert.equal(r.images.length, 11, '写真11枚');
  assert.ok(r.images.every((x) => x.startsWith('data:image/')), 'ページの中の画像データをそのまま使う');
  await page.close();
});

test('何も入っていない本物の出品画面からは、最初から出ている「らくらくメルカリ便」のほかは何も読まない（「変更する」などの文字を値にしない）', async () => {
  const page = await open('mercari_sell.html', 'https://jp.mercari.com/sell/create');
  const r = await page.evaluate(() => FrimaMercariPage.readEditForm(document));
  assert.deepEqual(
    [r.item.title, r.item.description, r.item.price, r.item.category, r.item.condition, r.item.shippingMethod, r.item.shippingPayer, r.item.shipFrom, r.item.daysToShip],
    ['', '', '', [], '', 'らくらくメルカリ便', '', '', '']
  );
  assert.deepEqual(r.images, []);
  await page.close();
});

test('他の人の出品は「自分の出品ではない」と分かる', async () => {
  const page = await open('mercari_item_other.html', 'https://jp.mercari.com/item/m12345678901');
  const r = await page.evaluate(() => FrimaMercariPage.readItem(document));
  assert.equal(r.isOwn, false);
  await page.close();
});

test('出品画面に入れる：入っている欄は変えない・ボタンやリンクは押さない・別の画面で選ぶ項目は知らせる', async () => {
  const page = await open('mercari_sell.html', 'https://jp.mercari.com/sell/create');
  await page.evaluate(() => {
    document.querySelector('textarea[name=description]').value = '前から書いてあった説明';
  });
  const tiny = Buffer.from('/9j/4AAQSkZJRgABAQ==', 'base64').toString('base64');
  const r = await page.evaluate(
    (img) =>
      FrimaMercariPage.fill(
        document,
        {
          title: 'テスト用の商品名 サンプル 学習参考書 最新版',
          description: '新しい説明',
          price: 3980,
          category: ['本・雑誌・漫画', '本', '語学・辞書・学習参考書'],
          brand: '',
          condition: '新品、未使用',
          shippingPayer: '送料込み(出品者負担)',
          shippingMethod: 'らくらくメルカリ便',
          shipFrom: '沖縄県',
          daysToShip: '1~2日で発送',
        },
        [{ base64: img, name: 'p_01.jpg', type: 'image/jpeg' }, { base64: img, name: 'p_02.jpg', type: 'image/jpeg' }]
      ),
    tiny
  );
  assert.deepEqual(r.filled, ['写真（2枚）', '商品名', '販売価格', '配送料の負担', '発送元の地域', '発送までの日数']);
  assert.deepEqual(r.skipped, ['商品の説明', '配送の方法'], '最初から出ている配送の方法が同じなら、そのまま');
  assert.deepEqual(r.manual, [
    'カテゴリー：「本・雑誌・漫画 > 本 > 語学・辞書・学習参考書」を選んでください（「カテゴリー」を押すと選ぶ画面が開きます）',
    '商品の状態：「新品、未使用」を選んでください（「商品の状態」を押すと選ぶ画面が開きます）',
  ]);
  assert.equal(r.notes.length, 1, 'AI出品サポートがオンなら知らせる');
  assert.match(r.notes[0], /AI出品サポート/);
  const v = await page.evaluate(() => ({
    t: document.querySelector('[name=name]').value,
    d: document.querySelector('textarea[name=description]').value,
    p: document.querySelector('[name=price]').value,
    payer: document.querySelector('[name=shippingPayer]').value,
    area: document.querySelector('[name=shippingFromArea]').value,
    days: document.querySelector('[name=shippingDuration]').value,
    files: Array.from(document.querySelector('[data-testid=photo-upload]').files).map((f) => f.name),
    templates: Array.from(document.querySelectorAll('details[id^=furima-assist] textarea')).map((x) => x.value),
    clicked: window.__clicked,
    events: window.__events,
    banner: document.getElementById('frima-copy-banner').textContent,
  }));
  assert.equal(v.t, 'テスト用の商品名 サンプル 学習参考書 最新版');
  assert.equal(v.d, '前から書いてあった説明', '自分で入れた内容は消さない');
  assert.equal(v.p, '3980');
  assert.equal(v.payer, '2');
  assert.equal(v.area, '47');
  assert.equal(v.days, '1');
  assert.deepEqual(v.files, ['p_01.jpg', 'p_02.jpg']);
  assert.deepEqual(v.templates, ['', ''], '参考ツールの定型文の欄には入れない');
  assert.equal(v.clicked, null, '出品する・変更する・選ぶ画面へのリンクは押さない');
  assert.deepEqual(v.events.sort(), ['name', 'photos', 'price', 'shippingDuration', 'shippingFromArea', 'shippingPayer'].sort(), '画面に変更を知らせる');
  assert.match(v.banner, /『出品する』はご自身で押してください/);
  assert.match(v.banner, /AI出品サポート」がオンです/);

  // もう一度押しても、入っている欄は変えない
  const r2 = await page.evaluate(() => FrimaMercariPage.fill(document, { title: '別の名前', price: 5000, shipFrom: '東京都' }, []));
  assert.deepEqual(r2.filled, []);
  assert.deepEqual(r2.skipped, ['商品名', '販売価格', '発送元の地域']);
  await page.close();
});

test('編集画面のように、もう選ばれている項目・写真は変えない（違うときは知らせる）', async () => {
  const page = await open('mercari_edit.html', 'https://jp.mercari.com/sell/edit/m57551859211');
  const r = await page.evaluate(() =>
    FrimaMercariPage.fill(document, { category: ['本・雑誌・漫画', '本', '語学・辞書・学習参考書'], condition: '未使用に近い', shippingMethod: 'ゆうゆうメルカリ便' }, [{ base64: 'AAAA', name: 'x.jpg' }])
  );
  assert.deepEqual(r.filled, []);
  assert.deepEqual(r.skipped, ['写真', 'カテゴリー']);
  assert.deepEqual(r.manual, [
    '商品の状態：今は「新品、未使用」です。「未使用に近い」に変えてください（「商品の状態」を押すと選ぶ画面が開きます）',
    '配送の方法：今は「らくらくメルカリ便」です。「ゆうゆうメルカリ便」に変えてください（「配送の方法」を押すと選ぶ画面が開きます）',
  ]);
  assert.deepEqual(r.notes, [], '編集画面の AI 出品サポートはオフ');
  await page.close();
});

test('出品画面：最初から出ている配送の方法と違えば知らせる。入れたあと AI に書き換えられたら知らせる', async () => {
  const page = await open('mercari_sell.html', 'https://jp.mercari.com/sell/create');
  const r = await page.evaluate(() =>
    FrimaMercariPage.fill(document, { title: 'コピーした商品名', shippingMethod: 'ゆうゆうメルカリ便' }, [{ base64: 'AAAA', name: 'x.jpg', type: 'image/jpeg' }])
  );
  assert.deepEqual(r.manual, ['配送の方法：今は「らくらくメルカリ便」です。「ゆうゆうメルカリ便」に変えてください（「配送の方法」を押すと選ぶ画面が開きます）']);
  // メルカリの AI が写真から商品名を書き換えた、という想定
  await page.evaluate(() => (document.querySelector('[name=name]').value = 'AIが考えた商品名'));
  await page.waitForFunction(() => /書き換わりました/.test(document.getElementById('frima-copy-banner').textContent), null, { timeout: 5000 });
  assert.match(await page.textContent('#frima-copy-banner'), /商品名が、入れたあとで書き換わりました/);
  assert.equal(await page.inputValue('[name=name]'), 'AIが考えた商品名', '入れ直しはしない（本人が決める）');
  assert.equal(await page.evaluate(() => window.__clicked), null, 'AI のスイッチも押さない');
  await page.close();
});

test('選択肢に同じ名前がないときは、勝手に選ばずに知らせる', async () => {
  const page = await open('mercari_sell.html', 'https://jp.mercari.com/sell/create');
  const r = await page.evaluate(() => FrimaMercariPage.fill(document, { shipFrom: '大阪', daysToShip: '翌日発送' }, []));
  assert.deepEqual(r.filled, ['発送元の地域'], '「大阪」は「大阪府」の1つだけに合うので選ぶ');
  assert.deepEqual(r.manual, ['発送までの日数：「翌日発送」を選んでください（選択肢に同じ名前がありませんでした）']);
  assert.equal(await page.evaluate(() => document.querySelector('[name=shippingDuration]').value), '');
  await page.close();
});

test('目印の上書き（設定画面の JSON）で、見つけ方を変えられる', async () => {
  const page = await open('mercari_sell.html', 'https://jp.mercari.com/sell/create');
  // メルカリが目印（name）と見出しを変えた、という想定
  await page.evaluate(() => {
    const el = document.querySelector('[name=name]');
    el.setAttribute('name', 'itemTitle');
    el.closest('[data-testid=input-name]').removeAttribute('data-testid');
    for (const h of document.querySelectorAll('h2')) if (h.textContent.trim() === '商品名') h.textContent = 'タイトル';
  });
  const r1 = await page.evaluate(() => FrimaMercariPage.fill(document, { title: 'A' }, []));
  assert.deepEqual(r1.filled, [], '目印と見出しが変わると見つからない');
  assert.deepEqual(r1.manual, ['商品名：A'], '見つからないことを知らせる');
  const r2 = await page.evaluate(() => FrimaMercariPage.fill(document, { title: 'A' }, [], { sell: { title: { selectors: ['input[name=itemTitle]'] } } }));
  assert.deepEqual(r2.filled, ['商品名']);
  await page.close();
});

test('「商品の状態」を選ぶ本物の画面で、コピー元と同じ行に印を付ける（押さない）', async () => {
  const page = await open('mercari_conditions.html', 'https://jp.mercari.com/sell/conditions');
  const r = await page.evaluate(() => FrimaMercariPage.markChoice(document, 'condition', '目立った傷や汚れなし'));
  assert.equal(r.found, true);
  assert.deepEqual(r.choices, ['新品、未使用', '未使用に近い', '目立った傷や汚れなし', 'やや傷や汚れあり', '傷や汚れあり', '全体的に状態が悪い']);
  assert.equal(await page.getAttribute('[data-testid="condition-3-row"]', 'data-frima-mark'), '1');
  assert.match(await page.textContent('[data-testid="condition-3-row"]'), /コピー元はこれ/);
  // 別の商品に切り替えると、前の印は消える
  await page.evaluate(() => FrimaMercariPage.markChoice(document, 'condition', '新品、未使用'));
  assert.equal(await page.locator('[data-frima-mark]').count(), 1);
  assert.equal(await page.getAttribute('[data-testid="condition-1-row"]', 'data-frima-mark'), '1');
  assert.equal((await page.textContent('main')).match(/コピー元はこれ/g).length, 1);
  assert.equal(await page.evaluate(() => window.__clicked), null, '行は押さない（選ぶのは本人）');
  assert.equal((await page.evaluate(() => FrimaMercariPage.markChoice(document, 'condition', 'ジャンク'))).found, false);
  await page.close();
});

test('「カテゴリー」を選ぶ本物の画面（いちばん上の段）で、コピー元の並びにある行に印を付ける（押さない）', async () => {
  const page = await open('mercari_categories.html', 'https://jp.mercari.com/sell/categories');
  const want = ['本・雑誌・漫画', '本', '語学・辞書・学習参考書'];
  const r = await page.evaluate((w) => FrimaMercariPage.markChoice(document, 'category', w), want);
  assert.equal(r.found, true);
  assert.equal(r.name, '本・雑誌・漫画');
  assert.equal(r.choices.length, 22, 'いちばん上の段は22種類');
  assert.equal(await page.locator('[data-frima-mark]').count(), 1);
  assert.match(await page.textContent('[data-frima-mark]'), /本・雑誌・漫画.*コピー元はこれ/);
  assert.equal(await page.evaluate(() => window.__clicked), null, '行は押さない（選ぶのは本人）');

  // 次の段（本・雑誌・漫画の中）に進んだ、という想定：並びのいちばん深いものに印を付ける
  await page.evaluate(() => {
    const rows = document.querySelectorAll('a[data-location^="listing_category_select:category_list"]');
    const names = ['本', '漫画', '雑誌', 'すべて'];
    rows.forEach((a, i) => {
      if (i < names.length) a.querySelector('div').textContent = names[i];
      else a.remove();
    });
  });
  const r2 = await page.evaluate((w) => FrimaMercariPage.markChoice(document, 'category', w), want);
  assert.equal(r2.name, '本');
  assert.equal((await page.textContent('main')).match(/コピー元はこれ/g).length, 1, '前の印は消える');
  await page.close();
});

test('出品した商品の一覧から、商品IDを並んでいる順に重ならないように集める', async () => {
  const page = await open('mercari_listings.html', 'https://jp.mercari.com/mypage/listings');
  const ids = await page.evaluate(() => FrimaMercariPage.listingIds(document));
  assert.deepEqual(ids, ['m11111111111', 'm22222222222', 'm33333333333'], '公開停止中の商品は入れない');
  const scan = await page.evaluate(() => FrimaMercariPage.listingScan(document));
  assert.deepEqual(scan.paused, ['m44444444444', 'm55555555555']);
  await page.close();
});

test('編集画面が読み込み終わったかを見分ける', async () => {
  const edit = await open('mercari_edit.html', 'https://jp.mercari.com/sell/edit/m57551859211');
  assert.deepEqual(await edit.evaluate(() => FrimaMercariPage.editFormReady(document)), { ready: true, hasPhoto: true, paused: false });
  // 公開停止中の商品の編集画面：「出品を一時停止する」の代わりに「出品を再開する」が出る
  await edit.evaluate(() => {
    const b = document.querySelector('button[data-testid="suspend-button"]');
    b.removeAttribute('data-testid');
    b.textContent = '出品を再開する';
  });
  assert.equal((await edit.evaluate(() => FrimaMercariPage.editFormReady(document))).paused, true);
  await edit.close();
  const sell = await open('mercari_sell.html', 'https://jp.mercari.com/sell/create');
  assert.equal((await sell.evaluate(() => FrimaMercariPage.editFormReady(document))).ready, false, '商品名が空なら、まだ');
  await sell.close();
});
