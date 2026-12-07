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

test('編集画面から読む：入力欄に入っている今の内容をそのまま読む（まだ選んでいない項目は空）', async () => {
  const page = await open('mercari_edit.html', 'https://jp.mercari.com/sell/edit/m57551859211');
  const r = await page.evaluate(() => FrimaMercariPage.readEditForm(document));
  assert.equal(r.isOwn, true);
  assert.equal(r.item.title, 'ウール ニット セーター グレー');
  assert.equal(r.item.description, '前から書いてあった説明');
  assert.equal(r.item.price, '3000');
  assert.deepEqual(r.item.category, ['レディース', 'トップス', 'ニット/セーター']);
  assert.equal(r.item.brand, 'ユニクロ');
  assert.equal(r.item.condition, '目立った傷や汚れなし');
  assert.equal(r.item.shippingPayer, '送料込み(出品者負担)');
  assert.equal(r.item.shippingMethod, 'らくらくメルカリ便');
  assert.equal(r.item.shipFrom, '東京都');
  assert.equal(r.item.daysToShip, '', 'まだ選んでいない項目は空');
  assert.deepEqual(r.images, [
    'https://static.mercdn.net/item/detail/orig/photos/m57551859211_1.jpg',
    'https://static.mercdn.net/item/detail/orig/photos/m57551859211_2.jpg',
  ]);
  // 何も選んでいない出品画面では、「〜を選択する」の文字を値として読まない
  const blank = await open('mercari_sell.html', 'https://jp.mercari.com/sell/create');
  const b = await blank.evaluate(() => FrimaMercariPage.readEditForm(document));
  assert.deepEqual(b.item.category, []);
  assert.equal(b.item.brand, '');
  assert.equal(b.item.shippingMethod, '');
  assert.equal(b.item.condition, '');
  await blank.close();
  await page.close();
});

test('他の人の出品は「自分の出品ではない」と分かる', async () => {
  const page = await open('mercari_item_other.html', 'https://jp.mercari.com/item/m12345678901');
  const r = await page.evaluate(() => FrimaMercariPage.readItem(document));
  assert.equal(r.isOwn, false);
  await page.close();
});

test('出品画面に入れる：入っている欄は変えない・ボタンやリンクは押さない・選べないものは知らせる', async () => {
  const page = await open('mercari_sell.html', 'https://jp.mercari.com/sell/create');
  const tiny = Buffer.from('/9j/4AAQSkZJRgABAQ==', 'base64').toString('base64');
  const r = await page.evaluate(
    (img) =>
      FrimaMercariPage.fill(
        document,
        {
          title: 'ウール ニット セーター グレー',
          description: '新しい説明',
          price: 3000,
          category: ['レディース', 'トップス', 'ニット/セーター'],
          brand: 'UNIQLO',
          condition: '目立った傷や汚れなし',
          shippingPayer: '送料込み(出品者負担)',
          shippingMethod: 'らくらくメルカリ便',
          shipFrom: '東京都',
          daysToShip: '1~2日で発送',
        },
        [{ base64: img, name: 'p_01.jpg', type: 'image/jpeg' }, { base64: img, name: 'p_02.jpg', type: 'image/jpeg' }]
      ),
    tiny
  );
  assert.deepEqual(r.filled, ['写真（2枚）', '商品名', '販売価格', '商品の状態', '配送料の負担', '発送元の地域', '発送までの日数']);
  assert.deepEqual(r.skipped, ['商品の説明']);
  assert.deepEqual(r.manual, [
    'カテゴリー：レディース > トップス > ニット/セーター',
    'ブランド：「UNIQLO」を選んでください',
    '配送の方法：「らくらくメルカリ便」を選んでください',
  ]);
  const v = await page.evaluate(() => ({
    t: document.getElementById('t').value,
    d: document.getElementById('d').value,
    p: document.getElementById('p').value,
    cond: document.getElementById('cond').value,
    payer: document.getElementById('payer').value,
    area: document.getElementById('area').value,
    days: document.getElementById('days').value,
    files: Array.from(document.getElementById('photos').files).map((f) => f.name),
    clicked: window.__clicked,
    events: window.__events,
    banner: document.getElementById('frima-copy-banner').textContent,
  }));
  assert.equal(v.t, 'ウール ニット セーター グレー');
  assert.equal(v.d, '前から書いてあった説明', '自分で入れた内容は消さない');
  assert.equal(v.p, '3000');
  assert.equal(v.cond, '3', 'カテゴリーの見出しの下にある「商品の状態」の欄を、カテゴリーと間違えない');
  assert.equal(v.payer, '2');
  assert.equal(v.area, '13');
  assert.equal(v.days, '1');
  assert.deepEqual(v.files, ['p_01.jpg', 'p_02.jpg']);
  assert.equal(v.clicked, null, '出品する・下書き・選択のリンクは押さない');
  assert.ok(v.events.includes('t') && v.events.includes('cond') && v.events.includes('photos'), '画面に変更を知らせる');
  assert.match(v.banner, /『出品する』はご自身で押してください/);

  // もう一度押しても、入っている欄は変えない
  const r2 = await page.evaluate(() => FrimaMercariPage.fill(document, { title: '別の名前', price: 5000, condition: '新品、未使用' }, []));
  assert.deepEqual(r2.filled, []);
  assert.deepEqual(r2.skipped, ['商品名', '販売価格', '商品の状態']);
  assert.equal(await page.evaluate(() => document.getElementById('t').value), 'ウール ニット セーター グレー');
  await page.close();
});

test('選択肢に同じ名前がないときは、勝手に選ばずに知らせる', async () => {
  const page = await open('mercari_sell.html', 'https://jp.mercari.com/sell/create');
  const r = await page.evaluate(() => FrimaMercariPage.fill(document, { condition: 'きれい', shipFrom: '北海道' }, []));
  assert.deepEqual(r.filled, []);
  assert.equal(r.manual.length, 2);
  assert.match(r.manual[0], /商品の状態：「きれい」を選んでください/);
  assert.equal(await page.evaluate(() => document.getElementById('cond').value), '');
  await page.close();
});

test('目印の上書き（設定画面の JSON）で、見つけ方を変えられる', async () => {
  const page = await open('mercari_sell.html', 'https://jp.mercari.com/sell/create');
  await page.evaluate(() => {
    document.querySelector('label[for=t]').textContent = '名前（変わった見出し）';
    document.querySelector('label[for=t]').closest('section').querySelector('h2').textContent = 'タイトルと説明';
  });
  const r1 = await page.evaluate(() => FrimaMercariPage.fill(document, { title: 'A' }, []));
  assert.deepEqual(r1.filled, [], '見出しが変わると見つからない');
  const r2 = await page.evaluate(() => FrimaMercariPage.fill(document, { title: 'A' }, [], { sell: { title: { selectors: ['#t'] } } }));
  assert.deepEqual(r2.filled, ['商品名']);
  await page.close();
});
