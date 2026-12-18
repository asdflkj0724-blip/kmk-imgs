// 「メルカリに反映」：メルカリの出品画面（見出しを再現したページ）に入れる。サイズごとに1件ずつの値と、1枚目の左上の文字
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const PF = require('../extension/src/product-form.js');

const listing = {
  id: 'abc',
  title: 'BUYMA の商品名',
  colors: ['ブラック'],
  sizes: ['S', 'M', 'L', 'XL'],
  mercari: {
    title: 'ダブルフェイス ウール ロングコート きれいめ 秋冬 キャメル ベージュ ブラック',
    description: '【商品について】\nやわらかいウールのコートです。',
    priceJpy: 6300,
    condition: '新品、未使用',
    shippingMethod: 'らくらくメルカリ便（宅急便 80サイズ）',
    category: 'レディース > ジャケット/アウター > ロングコート',
  },
};

test('メルカリの出品画面の URL だけを見分ける', () => {
  assert.equal(PF.isMercariUrl('https://jp.mercari.com/sell/create'), true);
  assert.equal(PF.isMercariUrl('https://jp.mercari.com/item/m123'), false);
  assert.equal(PF.isMercariUrl('https://jp.mercari.com.evil.example/sell/create'), false);
});

test('サイズごとに1件ずつ：S〜XL の4件。色が1つなら色では分けない', () => {
  const vs = PF.mercariVariants(listing);
  assert.deepEqual(vs.map((v) => v.label), ['S', 'M', 'L', 'XL']);
  const two = PF.mercariVariants({ colors: ['ブラック', 'グレー'], sizes: ['S', 'M'] });
  assert.deepEqual(two.map((v) => v.key), ['ブラック / S', 'ブラック / M', 'グレー / S', 'グレー / M']);
  assert.equal(two[0].label, 'ブラック S');
  assert.deepEqual(PF.mercariVariants({ colors: [], sizes: [] }).map((v) => v.key), ['']);
});

test('商品名の後ろにサイズ（40文字以内）、説明文の先頭にこの出品のサイズ', () => {
  const v = PF.mercariValues(listing, {}, PF.mercariVariants(listing)[3], { footer: '新品・未使用です。', shippingFrom: '東京都', shippingDays: '2~3日で発送' });
  assert.ok(v.title.endsWith(' XLサイズ'), v.title);
  assert.ok(Array.from(v.title).length <= 40);
  assert.ok(v.description.startsWith('【この出品のサイズ】XL\nほかのサイズは別の出品で出しています。\n\n【商品について】'), v.description);
  assert.ok(v.description.endsWith('新品・未使用です。'));
  assert.equal(v.price, '6300');
  assert.equal(v.label, 'XL');
  // 長い説明文でも、最後の文を残して1000文字以内
  const long = PF.mercariValues({ ...listing, mercari: { ...listing.mercari, description: 'あ'.repeat(1200) } }, {}, null, { footer: 'おわり' });
  assert.ok(Array.from(long.description).length <= 1000);
  assert.ok(long.description.endsWith('おわり'));
  // フリーサイズは「フリーサイズサイズ」にしない
  const free = PF.mercariValues({ ...listing, sizes: ['フリーサイズ'] }, {}, { key: 'フリーサイズ', size: 'フリーサイズ', color: '', label: 'フリーサイズ' });
  assert.ok(free.title.endsWith(' フリーサイズ'));
});

test('見出しから欄を探して入れる（shadow DOM の中も）。ボタンは押さない', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(fs.readFileSync(path.join(__dirname, 'fixtures/mercari_sell.html'), 'utf8'));
    await page.addScriptTag({ content: fs.readFileSync(path.join(__dirname, '../extension/src/mercari-fill.js'), 'utf8') });
    const values = PF.mercariValues(listing, {}, PF.mercariVariants(listing)[0], { shippingFrom: '東京都', shippingDays: '2~3日で発送' });
    values.images = [{ name: 'a_01.jpg', type: 'image/jpeg', base64: Buffer.from('jpg').toString('base64') }];
    const r = await page.evaluate((v) => RakuMercariFill.fillMercariAll(document, v), values);
    assert.deepEqual(r.filled, ['商品画像（1枚）', '商品名', '商品の説明', '販売価格', '商品の状態', '配送料の負担', '発送元の地域', '発送までの日数']);
    assert.deepEqual(r.missing, []);
    const got = await page.evaluate(() => ({
      name: document.getElementById('name').value,
      desc: document.getElementById('desc').value,
      price: document.getElementById('price').value,
      fee: document.getElementById('fee').value,
      cond: document.getElementById('cond').selectedOptions[0].textContent,
      payer: document.getElementById('payerHost').shadowRoot.getElementById('payer').selectedOptions[0].textContent,
      area: document.getElementById('area').selectedOptions[0].textContent,
      days: document.getElementById('days').selectedOptions[0].textContent,
      files: document.getElementById('photos').files.length,
      clicked: window.__clicked || null,
      banner: document.getElementById('rakushuppin-banner').textContent,
    }));
    assert.ok(got.name.endsWith(' Sサイズ'));
    assert.ok(got.desc.startsWith('【この出品のサイズ】S'));
    assert.equal(got.price, '6300');
    assert.equal(got.fee, '', '手数料の欄には入れない');
    assert.equal(got.cond, '新品、未使用');
    assert.equal(got.payer, '送料込み(出品者負担)');
    assert.equal(got.area, '東京都');
    assert.equal(got.days, '2～3日で発送', '「~」と「～」の違いは気にしない');
    assert.equal(got.files, 1);
    assert.equal(got.clicked, null, '出品する・下書きに保存するは押さない');
    assert.match(got.banner, /カテゴリはご自身で選んでください/);

    // 2回押しても、入っている欄は変えず、画像も2重に入れない
    const r2 = await page.evaluate((v) => RakuMercariFill.fillMercariAll(document, { ...v, title: '別の名前' }), values);
    assert.deepEqual(r2.filled, []);
    assert.ok(r2.skipped.includes('商品名') && r2.skipped.includes('商品画像'));

    // 調べる機能は、入っている内容を読まない
    const info = await page.evaluate(() => RakuMercariFill.inspectMercari(document));
    assert.ok(info.selects.some((s) => s.name === 'shippingPayer' && s.inShadow));
    assert.ok(!JSON.stringify(info).includes('ロングコート'));
  } finally {
    await browser.close();
  }
});

test('1枚目の左上にサイズの文字を入れる（白い画像の左上が暗くなる）', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.addScriptTag({ content: fs.readFileSync(path.join(__dirname, '../extension/src/images.js'), 'utf8') });
    const res = await page.evaluate(async () => {
      const c = new OffscreenCanvas(600, 600);
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, 600, 600);
      const src = new Uint8Array(await (await c.convertToBlob({ type: 'image/jpeg' })).arrayBuffer());
      const out = await BuymaImages.addCornerLabel(src, 'XL', 0.9);
      const bmp = await createImageBitmap(new Blob([out], { type: 'image/jpeg' }));
      const k = new OffscreenCanvas(600, 600).getContext('2d');
      k.drawImage(bmp, 0, 0);
      const px = (x, y) => Array.from(k.getImageData(x, y, 1, 1).data.slice(0, 3));
      return { w: bmp.width, corner: px(22, 22), center: px(300, 300), same: (await BuymaImages.addCornerLabel(src, '', 0.9)) === src };
    });
    assert.equal(res.w, 600);
    assert.ok(res.corner.every((v) => v < 120), `左上が暗い: ${res.corner}`);
    assert.ok(res.center.every((v) => v > 240), `真ん中は白いまま: ${res.center}`);
    assert.equal(res.same, true, '文字がなければそのまま');
  } finally {
    await browser.close();
  }
});
