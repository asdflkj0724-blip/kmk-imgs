// 「BUYMAに反映」：BUYMA の出品画面（スマホで見た見出しを再現したページ）に入れる
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const PF = require('../extension/src/product-form.js');

test('BUYMA に入れる値：価格は整数、出品メモに仕入れ先と仕入れ値', () => {
  const v = PF.buymaValues(
    { title: 'ウール ワイドパンツ', description: '説明', priceJpy: '12800' },
    { url: 'https://item.taobao.com/item.htm?id=1', price: { min: 199, max: 239, currency: 'CNY' }, shopName: 'MAMC旗舰店' }
  );
  assert.equal(v.price, '12800');
  assert.equal(v.shopName, 'MAMC正規販売店'); // ブランド名＋正規販売店（ブランド不明なら店名から）
  assert.equal(PF.shopLabel('MAMC(エムエーエムシー)', ''), 'MAMC正規販売店');
  assert.equal(PF.shopLabel('', '小众女装店'), '');
  assert.equal(v.memo, '仕入れ先：https://item.taobao.com/item.htm?id=1\n仕入れ値：199〜239 CNY\n（ラク出品で作成）');
  assert.equal(PF.isBuymaUrl('https://www.buyma.com/my/sell/new/'), true);
  assert.equal(PF.isBuymaUrl('https://buyma.com.evil.example/'), false);
  // BUYMA Partners・お試し環境・API の画面は出品画面ではない
  assert.equal(PF.isBuymaUrl('https://partners.buyma.com/sandbox_shops'), false);
  assert.equal(PF.isBuymaUrl('https://personal-shopper-sandbox.buyma.com/login'), false);
  assert.equal(PF.isBuymaUrl('https://specification.personal-shopper-api.buyma.com/'), false);
});

test('見出しから欄を探して入れる。入っている欄は上書きせず、ボタンは押さない', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(fs.readFileSync(path.join(__dirname, 'fixtures/buyma_new_listing.html'), 'utf8'));
    await page.addScriptTag({ content: fs.readFileSync(path.join(__dirname, '../extension/src/buyma-fill.js'), 'utf8') });
    const r = await page.evaluate(() =>
      RakuBuymaFill.fillBuyma(document, {
        title: 'ウール ワイドパンツ グレー',
        description: '【商品について】\nやわらかいウールです。',
        price: '12800',
        shopName: 'MAMC旗舰店',
        memo: '仕入れ先：https://item.taobao.com/item.htm?id=1',
      })
    );
    assert.deepEqual(r.filled, ['商品名', '商品コメント', '商品価格', '買付先ショップ名']);
    assert.deepEqual(r.skipped, ['出品メモ']);
    assert.deepEqual(r.missing, []);
    const vals = await page.evaluate(() => ({
      itemName: document.getElementById('itemName').value,
      comment: document.getElementById('comment').value,
      price: document.getElementById('price').value,
      refPriceValue: document.getElementById('refPriceValue').value,
      shop: document.getElementById('shop').value,
      brand: document.getElementById('brand').value,
      memo: document.getElementById('memo').value,
      clicked: window.__clicked || null,
      events: window.__events,
      banner: document.getElementById('rakushuppin-banner').textContent,
    }));
    assert.equal(vals.itemName, 'ウール ワイドパンツ グレー');
    assert.equal(vals.comment, '【商品について】\nやわらかいウールです。');
    assert.equal(vals.price, '12800');
    assert.equal(vals.refPriceValue, '', '参考価格には入れない');
    assert.equal(vals.shop, 'MAMC旗舰店');
    assert.equal(vals.brand, '', 'ブランドには入れない');
    assert.equal(vals.memo, '前からあるメモ', '自分で入れた内容は消さない');
    assert.equal(vals.clicked, null, 'ボタン（出品する・下書き保存）は押さない');
    assert.ok(vals.events.includes('itemName'), '画面が気づけるよう input イベントを出す');
    assert.match(vals.banner, /「入力内容を確認する」を押してください/);
  } finally {
    await browser.close();
  }
});

test('欄が見つからないページでは、何も入れずに知らせる', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent('<html><body><h1>マイページ</h1><input type="text" id="q"></body></html>');
    await page.addScriptTag({ content: fs.readFileSync(path.join(__dirname, '../extension/src/buyma-fill.js'), 'utf8') });
    const r = await page.evaluate(() => RakuBuymaFill.fillBuyma(document, { title: 'x', price: '1' }));
    assert.deepEqual(r.filled, []);
    assert.deepEqual(r.missing, ['商品名', '商品価格']);
    assert.equal(await page.evaluate(() => document.getElementById('q').value), '');
  } finally {
    await browser.close();
  }
});

// ---- パソコンの BUYMA の出品画面（部品の作りを再現したページ）で、全部入れる ----
const TINY_JPEG =
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==';

async function openPcPage() {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.setContent(fs.readFileSync(path.join(__dirname, 'fixtures/buyma_pc_listing.html'), 'utf8'));
  await page.addScriptTag({ content: fs.readFileSync(path.join(__dirname, '../extension/src/buyma-fill.js'), 'utf8') });
  return { browser, page };
}

const FULL = {
  title: 'ウール ワイドパンツ グレー',
  description: '【商品について】\nやわらかいウールです。',
  price: '12800',
  shopName: 'MAMC旗舰店',
  memo: '仕入れ先：https://item.taobao.com/item.htm?id=1',
  sizeNote: 'ウエスト 約70cm',
  category: 'レディースファッション > ボトムス > パンツ',
  brand: 'MAMC',
  colors: ['オートミール', 'キャラメルブラウン', 'ミルクホワイト'],
  sizes: ['S', 'M', '均码'],
  shipping: '日本郵便 - ゆうパック｜【通常便（本州・四国・九州）】ご購入後3～5日で発送',
  images: [
    { name: 'taobao_1_01.jpg', type: 'image/jpeg', base64: TINY_JPEG },
    { name: 'taobao_1_02.jpg', type: 'image/jpeg', base64: TINY_JPEG },
  ],
};

test('パソコンの出品画面：文字・カテゴリ3段・ブランド・配送方法・画像を1回で入れる', async () => {
  const { browser, page } = await openPcPage();
  try {
    const r = await page.evaluate((v) => RakuBuymaFill.fillBuymaAll(document, v), FULL);
    const got = await page.evaluate(() => ({
      title: document.getElementById('title').value,
      price: document.getElementById('price').value,
      sizeNote: document.getElementById('sizeNote').value,
      colors: Array.from(document.querySelectorAll('#colorRows tr')).map((tr) => [tr.querySelector('.Select-value-label').textContent, tr.querySelector('input').value]),
      sizes: Array.from(document.querySelectorAll('#sizeRows tr')).map((tr) => [tr.querySelector('input').value, tr.querySelector('.Select-value-label').textContent]),
      category: window.__category,
      brand: window.__brand,
      shipping: Array.from(document.querySelectorAll('#ship input')).map((i) => i.checked),
      files: window.__files,
      clicked: window.__clicked || null,
    }));
    assert.equal(got.title, 'ウール ワイドパンツ グレー');
    assert.equal(got.price, '12800');
    assert.equal(got.sizeNote, 'ウエスト 約70cm');
    assert.deepEqual(got.colors, [['ベージュ系', 'オートミール'], ['ブラウン（茶色）系', 'キャラメルブラウン'], ['ホワイト（白）系', 'ミルクホワイト']], '色の系統を選び、色名を入れ、足りない行は「追加」で増やす');
    assert.deepEqual(got.sizes, [['S', '指定なし'], ['M', '指定なし'], ['均码', '指定なし']], 'サイズ名に1行ずつ入れ、参考日本サイズは「指定なし」');
    assert.deepEqual(got.category, ['レディースファッション', 'ボトムス', 'パンツ']);
    assert.equal(got.brand, 'MAMC(エムエーエムシー)', '読み方付きの同じ名前の候補を選ぶ');
    assert.deepEqual(got.shipping, [true, false, false, false, false], '説明文まで一致する1行だけ');
    assert.deepEqual(got.files.map((f) => [f.name, f.type]), [['taobao_1_01.jpg', 'image/jpeg'], ['taobao_1_02.jpg', 'image/jpeg']]);
    assert.ok(got.files[0].size > 100);
    assert.equal(got.clicked, null, '確定・下書き保存のボタンは押さない');
    assert.ok(r.filled.includes('カテゴリ（レディースファッション > ボトムス > パンツ）'));
    assert.ok(r.filled.includes('商品画像（2枚）'));
  } finally {
    await browser.close();
  }
});

test('合わないカテゴリ・同じ名前が複数ある配送方法は、勝手に選ばずに知らせる', async () => {
  const { browser, page } = await openPcPage();
  try {
    const r = await page.evaluate(
      (v) => RakuBuymaFill.fillBuymaAll(document, v),
      { title: 'x', category: 'キッズ > 靴', brand: '', shipping: '日本郵便 - ゆうパック' }
    );
    const got = await page.evaluate(() => ({
      category: window.__category || [],
      shipping: Array.from(document.querySelectorAll('#ship input')).map((i) => i.checked),
      noBrand: document.getElementById('noBrand').checked,
    }));
    assert.deepEqual(got.category, []);
    assert.deepEqual(got.shipping, [false, false, false, false, false]);
    assert.equal(got.noBrand, false, '「ブランド指定なし」も勝手に選ばない');
    assert.ok(r.notes.some((n) => n.includes('カテゴリ「キッズ」')));
    assert.ok(r.notes.some((n) => n.includes('2つある')));
    assert.ok(r.notes.some((n) => n.includes('ブランドは仕入れ先で確認できなかった')));
  } finally {
    await browser.close();
  }
});

test('配送方法の取り込み：名前と説明文を一言一句そのまま。使えない行は除く', async () => {
  const { browser, page } = await openPcPage();
  try {
    const list = await page.evaluate(() => RakuBuymaFill.readShippingOptions(document));
    assert.deepEqual(list, [
      '日本郵便 - ゆうパック｜【通常便（本州・四国・九州）】ご購入後3～5日で発送',
      '日本郵便 - ゆうパック｜【通常便（北海道・沖縄・離島）】ご購入後3～4日で発送',
      'ヤマト運輸 - ネコポス｜追跡番号付きポスト投函でのお届けです。',
      'ヤマト運輸　-　宅急便',
    ]);
    // 取り込んだ名前なら必ず1行に決まる
    for (const name of list) {
      const n = await page.evaluate((s) => RakuBuymaFill.matchShipping(
        Array.from(document.querySelectorAll('#ship tr')).filter((tr) => !tr.className.includes('disabled')).map((tr) => {
          const ps = tr.querySelectorAll('td p');
          const d = tr.querySelector('.bmm-c-form-table__desc');
          return { name: ps[0].textContent.trim(), desc: d ? d.textContent.trim() : '' };
        }), s).length, name);
      assert.equal(n, 1, name);
    }
  } finally {
    await browser.close();
  }
});

test('すでに選ばれているカテゴリ・チェックの付いた配送方法・登録済みの画像は変えない', async () => {
  const { browser, page } = await openPcPage();
  try {
    await page.evaluate(async () => {
      // カテゴリを先に自分で選んでおく
      const c = document.querySelector('#catLevels .Select-control');
      c.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
      await new Promise((r) => setTimeout(r, 120));
      document.querySelectorAll('.Select-option')[1].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
      await new Promise((r) => setTimeout(r, 120));
      document.querySelector('#ship tr').click();
      document.querySelector('.bmm-c-img-upload__box').classList.remove('bmm-c-img-upload__box--empty');
    });
    const r = await page.evaluate((v) => RakuBuymaFill.fillBuymaAll(document, v), FULL);
    const got = await page.evaluate(() => ({ category: window.__category, files: window.__files || null }));
    assert.deepEqual(got.category, ['メンズファッション']);
    assert.equal(got.files, null);
    assert.ok(r.skipped.includes('カテゴリ'));
    assert.ok(r.skipped.includes('配送方法'));
    assert.ok(r.skipped.includes('商品画像'));
  } finally {
    await browser.close();
  }
});

test('カテゴリ：候補を読んで、番号で選ぶ（拡張機能の画面が AI と相談しながら使う）', async () => {
  const { browser, page } = await openPcPage();
  try {
    const lv0 = await page.evaluate(() => RakuBuymaFill.categoryLevel(document, 0));
    assert.deepEqual({ exists: lv0.exists, selected: lv0.selected, options: lv0.options }, { exists: true, selected: '', options: ['レディースファッション', 'メンズファッション'] });
    // 名前がはっきり合えば、AI に聞かずに選べる
    assert.equal(PF.localCategoryPick(lv0.options, 'レディース'), 0);
    assert.equal(await page.evaluate(() => RakuBuymaFill.categoryPick(document, 0, 0)), 'レディースファッション');
    const lv1 = await page.evaluate(() => RakuBuymaFill.categoryLevel(document, 1));
    assert.deepEqual(lv1.options, ['ボトムス', 'アウター']);
    assert.equal(await page.evaluate(() => RakuBuymaFill.categoryPick(document, 1, 0)), 'ボトムス');
    const lv2 = await page.evaluate(() => RakuBuymaFill.categoryLevel(document, 2));
    assert.deepEqual(lv2.options, ['パンツ', 'スカート']);
    // -1 なら選ばずに閉じる
    assert.equal(await page.evaluate(() => RakuBuymaFill.categoryPick(document, 2, -1)), '');
    assert.deepEqual(await page.evaluate(() => window.__category), ['レディースファッション', 'ボトムス']);
    assert.deepEqual(await page.evaluate(() => RakuBuymaFill.categoryLevel(document, 3)), { exists: false });
  } finally {
    await browser.close();
  }
});

test('ブランドがわからないとき、設定がオンなら「ブランド指定なし」にチェック', async () => {
  const { browser, page } = await openPcPage();
  try {
    const r = await page.evaluate(() => RakuBuymaFill.fillBuymaAll(document, { brand: '', noBrandIfUnknown: true, categoryByPopup: true }));
    assert.equal(await page.evaluate(() => document.getElementById('noBrand').checked), true);
    assert.ok(r.filled.includes('ブランド（指定なし）'));
    assert.equal(await page.evaluate(() => window.__category || null), null, 'categoryByPopup のときはカテゴリに触らない');
  } finally {
    await browser.close();
  }
});

test('カテゴリの名前の分け方と、はっきり合うものだけを選ぶ', () => {
  assert.deepEqual(PF.categorySegments('レディースファッション > ボトムス ＞ スカート'), ['レディースファッション', 'ボトムス', 'スカート']);
  assert.equal(PF.localCategoryPick(['レディース', 'メンズ'], 'レディースファッション'), 0);
  assert.equal(PF.localCategoryPick(['スカート', 'ロングスカート'], 'スカート'), 0, '完全に同じものを優先');
  assert.equal(PF.localCategoryPick(['ワンピース', 'オールインワン'], 'パンツ'), -1, '合わなければ AI に聞く');
});

test('色・サイズ欄の下調べ：タブ・選択欄の候補を集め、値は何も変えない', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(fs.readFileSync(path.join(__dirname, 'fixtures/buyma_pc_listing.html'), 'utf8'));
    await page.addScriptTag({ content: fs.readFileSync(path.join(__dirname, '../extension/src/buyma-fill.js'), 'utf8') });
    const before = await page.evaluate(() => document.body.innerHTML.length);
    const info = await page.evaluate(() => RakuBuymaFill.inspectVariation(document));
    assert.equal(info.found, true);
    assert.ok(info.tabs.length >= 1);
    assert.ok(info.tabs.every((t) => typeof t.html === 'string' && Array.isArray(t.selects)));
    // 出品ボタンなどは押していない（ページの中身が大きく変わっていない）
    const after = await page.evaluate(() => document.body.innerHTML.length);
    assert.ok(Math.abs(after - before) < 2000);
    const none = await page.evaluate(() => RakuBuymaFill.inspectVariation(document.createElement('div')));
    assert.equal(none.found, false);
  } finally {
    await browser.close();
  }
});

test('買付先メモ：仕入れ先の URL・買付先名・仕入れ値を入れる。入っていれば変えず、行の追加は押さない', async () => {
  const { browser, page } = await openPcPage();
  try {
    const v = { ...FULL, images: [], sourceUrl: 'https://item.taobao.com/item.htm?id=7001', sourceName: 'MAMC旗舰店', sourceNote: '仕入れ値：199〜239 CNY' };
    const r = await page.evaluate((x) => {
      document.getElementById('memoAdd').addEventListener('click', () => (window.__memoAdd = true));
      return RakuBuymaFill.fillBuymaAll(document, x);
    }, v);
    const got = await page.evaluate(() => ({
      url: document.getElementById('memoUrl').value,
      name: document.getElementById('memoName').value,
      note: document.getElementById('memoNote').value,
      added: !!window.__memoAdd,
    }));
    assert.deepEqual(got, { url: 'https://item.taobao.com/item.htm?id=7001', name: 'MAMC旗舰店', note: '仕入れ値：199〜239 CNY', added: false });
    assert.ok(r.filled.includes('買付先メモ（URL）'));
    const again = await page.evaluate((x) => RakuBuymaFill.fillBuymaAll(document, { ...x, sourceUrl: 'https://example.com/other' }), v);
    assert.ok(again.skipped.includes('買付先メモ（URL）'));
    assert.equal(await page.evaluate(() => document.getElementById('memoUrl').value), 'https://item.taobao.com/item.htm?id=7001');
  } finally {
    await browser.close();
  }
});

test('買付先メモの URL：タオバオ・天猫は商品番号だけにし、名前がなければサイト名', () => {
  assert.equal(PF.cleanSourceUrl('https://item.taobao.com/item.htm?spm=a1z10.1&id=7001&ns=1&abbucket=3#detail'), 'https://item.taobao.com/item.htm?id=7001');
  assert.equal(PF.cleanSourceUrl('https://detail.tmall.com/item.htm?id=6002&skuId=9'), 'https://detail.tmall.com/item.htm?id=6002');
  assert.equal(PF.cleanSourceUrl('https://shop.example.com/p/1?color=red'), 'https://shop.example.com/p/1?color=red');
  assert.equal(PF.cleanSourceUrl('not a url'), '');
  const v = PF.buymaValues({ title: 'x' }, { url: 'https://item.taobao.com/item.htm?id=1', price: { min: 199, max: 239, currency: 'CNY' } });
  assert.equal(v.sourceUrl, 'https://item.taobao.com/item.htm?id=1');
  assert.equal(v.sourceName, 'タオバオ');
  assert.equal(v.sourceNote, '仕入れ値：199〜239 CNY');
});

test('色の系統：色名の最後のほうにある色の言葉で決める', () => {
  const F = require('../extension/src/buyma-fill.js');
  assert.equal(F.colorFamily('ミルクホワイト'), 'ホワイト');
  assert.equal(F.colorFamily('キャラメルブラウン'), 'ブラウン');
  assert.equal(F.colorFamily('グレーピンク'), 'ピンク');
  assert.equal(F.colorFamily('オートミール'), 'ベージュ');
  assert.equal(F.colorFamily('ブルー小花柄'), 'マルチカラー');
  assert.equal(F.colorFamily('ネイビー'), 'ネイビー');
  assert.equal(F.colorFamily('なぞの色'), '');
});

test('配送方法を複数選ぶ', async () => {
  const { browser, page } = await openPcPage();
  try {
    const r = await page.evaluate(() =>
      RakuBuymaFill.fillBuymaAll(document, {
        shippingList: ['日本郵便 - ゆうパック｜【通常便（本州・四国・九州）】ご購入後3～5日で発送', '日本郵便 - ゆうパック｜【通常便（北海道・沖縄・離島）】ご購入後3～4日で発送'],
      })
    );
    const checked = await page.evaluate(() => Array.from(document.querySelectorAll('#ship input')).map((i) => i.checked));
    assert.deepEqual(checked.slice(0, 2), [true, true]);
    assert.ok(r.filled.includes('配送方法（2件）'));
  } finally {
    await browser.close();
  }
});

test('カテゴリ：候補が多くて見えている分しか出さない一覧でも、スクロールして全部集め、名前で選べる', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(`<html><body>
      <div class="bmm-l-grid"><div class="bmm-l-col bmm-l-col-3"><div class="bmm-c-summary"><p class="bmm-c-summary__ttl">カテゴリ</p></div></div>
      <div class="bmm-l-col bmm-l-col-9"><div class="Select" id="s"><div class="Select-control"><div class="Select-placeholder">選択してください</div></div></div></div></div>
      <script>
        const ALL = ['レディースファッション', 'メンズファッション', 'ベビー・キッズ', 'ビューティー', 'ライフスタイル', 'スポーツ', 'ホビー', 'ペット', 'グルメ', 'その他'];
        const sel = document.getElementById('s');
        sel.querySelector('.Select-control').addEventListener('mousedown', () => {
          const open = sel.querySelector('.Select-menu-outer');
          if (open) return open.remove();
          const outer = document.createElement('div');
          outer.className = 'Select-menu-outer';
          const menu = document.createElement('div');
          menu.className = 'Select-menu';
          menu.style.cssText = 'height:60px;overflow:auto;position:relative';
          const inner = document.createElement('div');
          inner.style.height = ALL.length * 30 + 'px';
          menu.appendChild(inner);
          // 見えている分（2〜3件）だけを出す作り
          const render = () => {
            inner.innerHTML = '';
            const from = Math.floor(menu.scrollTop / 30);
            for (let k = from; k < Math.min(ALL.length, from + 3); k++) {
              const o = document.createElement('div');
              o.className = 'Select-option';
              o.style.cssText = 'position:absolute;top:' + k * 30 + 'px;height:30px';
              o.textContent = ALL[k];
              o.addEventListener('mousedown', () => {
                outer.remove();
                sel.querySelector('.Select-control').innerHTML = '<div class="Select-value"><span class="Select-value-label">' + ALL[k] + '</span></div>';
              });
              inner.appendChild(o);
            }
          };
          menu.addEventListener('scroll', render);
          outer.appendChild(menu);
          sel.appendChild(outer);
          render();
        });
      </script></body></html>`);
    await page.addScriptTag({ content: fs.readFileSync(path.join(__dirname, '../extension/src/buyma-fill.js'), 'utf8') });
    const r = await page.evaluate(async () => {
      const lv = await RakuBuymaFill.categoryLevel(document, 0);
      const name = await RakuBuymaFill.categoryPick(document, 0, 'ペット');
      return { n: lv.options.length, last: lv.options[lv.options.length - 1], name };
    });
    assert.equal(r.n, 10, 'スクロールして10件すべて集める');
    assert.equal(r.last, 'その他');
    assert.equal(r.name, 'ペット', '見えていない候補も、スクロールして探して選ぶ');
  } finally {
    await browser.close();
  }
});

test('カテゴリ：選ばれている段も、候補を読み直して別のものに選び直せる', async () => {
  const { browser, page } = await openPcPage();
  try {
    const r = await page.evaluate(async () => {
      const F = RakuBuymaFill;
      const first = await F.categoryPick(document, 0, 'レディースファッション');
      const again = await F.categoryLevel(document, 0, true);
      const open = !!document.querySelector('.sell-category-select .Select-menu-outer');
      const changed = await F.categoryPick(document, 0, 'メンズファッション', true);
      return { first, selected: again.selected, options: again.options, open, changed };
    });
    assert.equal(r.first, 'レディースファッション');
    assert.equal(r.selected, 'レディースファッション');
    assert.deepEqual(r.options, ['レディースファッション', 'メンズファッション']);
    assert.equal(r.open, false, '読んだら一覧を閉じる');
    assert.equal(r.changed, 'メンズファッション');
  } finally {
    await browser.close();
  }
});

test('カテゴリ（最後の手段）：画面のしくみ（React）の「押したときの処理」を直接呼んで選ぶ', async () => {

  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(`<html><body>
      <div class="bmm-l-grid"><p class="bmm-c-summary__ttl">カテゴリ</p>
      <div class="Select" id="s"><div class="Select-control"><div class="Select-placeholder">選択してください</div></div>
      <div class="Select-menu-outer"><div class="Select-menu">
        <div class="grouped Select-option is-disabled"><div class="bmm-c-select-option"><p class="bmm-c-select-option__main">最近出品したカテゴリから選択</p></div></div>
        <div class="grouped Select-option" id="o2"><div class="bmm-c-select-option"><p class="bmm-c-select-option__main">スニーカー</p><p class="bmm-c-select-option__note">メンズファッション &gt; 靴・ブーツ・サンダル</p></div></div>
      </div></div></div></div>
      <script>
        // 押した合図（mousedown など）は受け付けず、React の props からしか選べない作り
        document.getElementById('o2')['__reactProps$test'] = {
          onMouseDown: () => {
            document.querySelector('.Select-menu-outer').remove();
            document.querySelector('.Select-control').innerHTML = '<div class="Select-value"><span class="Select-value-label">メンズファッション</span></div>';
          },
        };
      </script></body></html>`);
    await page.addScriptTag({ content: fs.readFileSync(path.join(__dirname, '../extension/src/page-pick.js'), 'utf8') });
    // 結果は <html> の印で受け取る（ページ側の Promise に頼らない）
    assert.equal(await page.evaluate(() => window.__rakuPickCategory(0, 'スニーカー（メンズファッション > 靴・ブーツ・サンダル）')), 'started');
    await page.waitForFunction(() => document.documentElement.getAttribute('data-raku-cat'), null, { timeout: 10000 });
    const r = JSON.parse(await page.evaluate(() => document.documentElement.getAttribute('data-raku-cat')));
    assert.equal(r.name, 'メンズファッション');
  } finally {
    await browser.close();
  }
});

test('カテゴリの欄を目立たせる：まだなら赤い太枠と「ここだけ手で選んでください」、選んだら緑', async () => {
  const { browser, page } = await openPcPage();
  try {
    const r = await page.evaluate(async () => {
      const F = RakuBuymaFill;
      const before = F.markCategory(document);
      const red = document.getElementById('rakushuppin-cat-guide').textContent;
      await F.categoryPick(document, 0, 'レディースファッション');
      const after = F.markCategory(document);
      const green = document.getElementById('rakushuppin-cat-guide').textContent;
      return { before, red, after, green, guides: document.querySelectorAll('#rakushuppin-cat-guide').length };
    });
    assert.deepEqual(r.before, []);
    assert.match(r.red, /ここだけ手で選んでください/);
    assert.deepEqual(r.after, ['レディースファッション']);
    assert.match(r.green, /✓ カテゴリ：レディースファッション/);
    assert.equal(r.guides, 1, '案内は1つだけ');
  } finally {
    await browser.close();
  }
});

test('カテゴリをあとから手で選ぶと、その瞬間にサイズが自動で入る', async () => {
  const { browser, page } = await openPcPage();
  try {
    const first = await page.evaluate(() =>
      RakuBuymaFill.fillBuymaAll(document, { categoryByPopup: true, sizes: ['S', 'M', '均码'], colors: [] })
    );
    assert.ok(first.notes.some((n) => /サイズは自動で入ります/.test(n)));
    // 人が3段とも選んだことにする
    await page.evaluate(async () => {
      const F = RakuBuymaFill;
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      for (const [i, name] of [[0, 'レディースファッション'], [1, 'ボトムス'], [2, 'パンツ']]) {
        for (let n = 0; n < 30 && !document.querySelectorAll('#catLevels .Select')[i]; n++) await wait(50);
        await F.categoryPick(document, i, name);
        await wait(300);
      }
    });
    await page.waitForFunction(() => /サイズ・タグを入れました/.test(document.getElementById('rakushuppin-banner').textContent), null, { timeout: 15000 });
    const sizes = await page.evaluate(() => Array.from(document.querySelectorAll('#sizeRows tr input')).map((i) => i.value));
    assert.deepEqual(sizes, ['S', 'M', '均码']);
  } finally {
    await browser.close();
  }
});

test('買付数量：「数量」の列や欄に、毎回10を入れる（入っている欄はそのまま）', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(`<html><body>
      <table><thead><tr><th>色</th><th>サイズ</th><th>買付可能数量</th></tr></thead>
      <tbody><tr><td>グレー</td><td>S</td><td><input type="text" id="q1"></td></tr>
      <tr><td>グレー</td><td>M</td><td><input type="text" id="q2" value="3"></td></tr></tbody></table>
      <input type="text" id="other"></body></html>`);
    await page.addScriptTag({ content: fs.readFileSync(path.join(__dirname, '../extension/src/buyma-fill.js'), 'utf8') });
    const r = await page.evaluate(() => RakuBuymaFill.fillBuymaAll(document, { quantity: 10, categoryByPopup: true }));
    const v = await page.evaluate(() => ['q1', 'q2', 'other'].map((id) => document.getElementById(id).value));
    assert.deepEqual(v, ['10', '3', '']);
    assert.ok(r.filled.some((f) => /買付数量（10・1か所）/.test(f)));
  } finally {
    await browser.close();
  }
});

test('シーズンは登録する時期で決める（9〜2月は秋冬、3〜8月は春夏）', () => {
  const F = require('../extension/src/buyma-fill.js');
  assert.deepEqual(F.seasonFor(new Date(2026, 11, 2)), { kind: 'AW', y: 2026 });
  assert.deepEqual(F.seasonFor(new Date(2027, 0, 15)), { kind: 'AW', y: 2026 });
  assert.deepEqual(F.seasonFor(new Date(2027, 3, 1)), { kind: 'SS', y: 2027 });
  const aw = { kind: 'AW', y: 2026 };
  assert.equal(F.seasonMatches('2026-27AW', aw), true);
  assert.equal(F.seasonMatches('2026-2027 秋冬', aw), true);
  assert.equal(F.seasonMatches('2025-26AW', aw), false);
  assert.equal(F.seasonMatches('2026SS', aw), false);
  assert.equal(F.seasonMatches('2027SS', { kind: 'SS', y: 2027 }), true);
});

test('タグ：日本未入荷は必ず。ほかは商品の文字に出てくるものだけ。在庫あり・スピード配送は付けない', () => {
  const F = require('../extension/src/buyma-fill.js');
  const names = ['日本未入荷', '在庫あり', 'スピード配送', 'オーバーサイズ', 'スタッズ', '追加料金設定あり'];
  assert.deepEqual(F.tagsFor(names, 'ゆったりしたオーバーサイズのジャケット。在庫あり。スピード配送'), ['日本未入荷', 'オーバーサイズ']);
  assert.deepEqual(F.tagsFor(names, ''), ['日本未入荷']); // 追加料金設定ありは付けない
});

test('購入期限：選べるいちばん先の日にする', async () => {
  const { chromium } = require('playwright');
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(`<div class="bmm-l-grid"><p class="bmm-c-summary__ttl">購入期限(日本時間)</p><input type="date" id="d" min="2026-12-02" max="2027-03-01" value="2026-12-30"></div>
      <div class="bmm-l-grid"><p class="bmm-c-summary__ttl">タグ</p><label><input type="checkbox">日本未入荷</label><label><input type="checkbox">在庫あり</label><label><input type="checkbox">追加料金設定あり</label><label><input type="checkbox">スピード配送</label></div>`);
    await page.addScriptTag({ path: require('path').join(__dirname, '../extension/src/buyma-fill.js') });
    const r = await page.evaluate(async () => {
      const rep = await RakuBuymaFill.fillBuymaAll(document, { categoryByPopup: true, colors: [], sizes: [], tagText: '' });
      return { d: document.getElementById('d').value, tags: Array.from(document.querySelectorAll('label input')).map((i) => i.checked), filled: rep.filled };
    });
    assert.equal(r.d, '2027-03-01');
    assert.deepEqual(r.tags, [true, false, false, false]); // 日本未入荷だけ
    assert.ok(r.filled.some((f) => /購入期限/.test(f)));
  } finally {
    await browser.close();
  }
});

test('購入期限：3か月後の同じ日の前日', () => {
  const F = require('../extension/src/buyma-fill.js');
  const f = (d) => { const t = F.deadlineFor(d); return `${t.getFullYear()}/${t.getMonth() + 1}/${t.getDate()}`; };
  assert.equal(f('2026-12-02T09:00:00'), '2027/3/1');
  assert.equal(f('2026-12-01T09:00:00'), '2027/2/28');
  assert.equal(f('2026-11-30T09:00:00'), '2027/2/28'); // 2月30日はないので、その月の最後の日
  assert.equal(f('2027-01-15T09:00:00'), '2027/4/14');
});

test('購入期限：BUYMA と同じ作りのカレンダー（月送りの矢印が外側）で、3か月後の前日を押す', async () => {
  const { chromium } = require('playwright');
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(`<div class="bmm-l-grid"><p class="bmm-c-summary__ttl">購入期限(日本時間)</p><input type="text" class="sell-term" id="d" value="2026/12/16"><div id="pop"></div></div>
<script>
  let y = 2026, m = 12;
  const min = new Date(2026, 11, 2), max = new Date(2027, 2, 2);
  const pop = document.getElementById('pop');
  function draw() {
    const first = new Date(y, m - 1, 1), dim = new Date(y, m, 0).getDate();
    let h = '<div class="react-datepicker"><button type="button" class="react-datepicker__navigation react-datepicker__navigation--next" aria-label="Next Month"><span>Next Month</span></button><div class="react-datepicker__month-container"><div class="react-datepicker__current-month">' + y + ' ' + m + '月</div><div>日</div><div>月</div><div>火</div><div>水</div><div>木</div><div>金</div><div>土</div><div class="react-datepicker__month">';
    for (let i = 0; i < first.getDay(); i++) h += '<div class="react-datepicker__day react-datepicker__day--disabled react-datepicker__day--outside-month" aria-disabled="true">' + (28 + i) + '</div>';
    for (let d = 1; d <= dim; d++) { const dt = new Date(y, m - 1, d); const off = dt < min || dt > max; h += '<div class="react-datepicker__day' + (off ? ' react-datepicker__day--disabled' : '') + '" aria-disabled="' + off + '" aria-label="' + (off ? 'Not available ' : 'Choose ') + y + '年' + m + '月' + d + '日" data-d="' + d + '">' + d + '</div>'; }
    for (let d = 1; d <= 3; d++) h += '<div class="react-datepicker__day react-datepicker__day--outside-month">' + d + '</div>';
    pop.innerHTML = h + '</div></div></div>';
    pop.querySelector('.react-datepicker__navigation--next').onclick = () => { m++; if (m > 12) { m = 1; y++; } draw(); };
    pop.querySelectorAll('[data-d]').forEach((el) => el.onclick = () => { if (el.getAttribute('aria-disabled') === 'true') return; document.getElementById('d').value = y + '/' + String(m).padStart(2, '0') + '/' + String(el.dataset.d).padStart(2, '0'); pop.innerHTML = ''; });
  }
  document.getElementById('d').onclick = () => draw();
</script>`);
    await page.addScriptTag({ path: require('path').join(__dirname, '../extension/src/buyma-fill.js') });
    const v = await page.evaluate(async () => {
      await RakuBuymaFill.fillBuymaAll(document, { categoryByPopup: true, colors: [], sizes: [], tagText: '', today: '2026-12-02T09:00:00' });
      return document.getElementById('d').value;
    });
    assert.equal(v, '2027/03/01'); // 選べるのは3/2まででも、3か月後の前日（3/1）にする
  } finally {
    await browser.close();
  }
});

test('色：すでに1色入っている画面でもう一度押すと、足りない色だけ下の行に足す（上書きしない）', async () => {
  const { browser, page } = await openPcPage();
  try {
    const got = await page.evaluate(async () => {
      const F = RakuBuymaFill;
      await F.fillBuymaAll(document, { categoryByPopup: true, colors: ['ベージュ'], sizes: [] });
      await new Promise((r) => setTimeout(r, 400));
      await F.fillBuymaAll(document, { categoryByPopup: true, colors: ['ベージュ', 'ブラウン'], sizes: [] });
      await new Promise((r) => setTimeout(r, 400));
      return Array.from(document.querySelectorAll('#colorRows tr')).map((tr) => [tr.querySelector('.Select-value-label').textContent, tr.querySelector('input').value]);
    });
    assert.deepEqual(got, [['ベージュ系', 'ベージュ'], ['ブラウン（茶色）系', 'ブラウン']]);
  } finally {
    await browser.close();
  }
});

test('シーズンは、いつも「設定なし」を選ぶ', async () => {
  const { chromium } = require('playwright');
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(`<div class="bmm-l-grid"><p class="bmm-c-summary__ttl">シーズン</p><select id="s"><option value="">選択してください</option><option value="0">設定なし</option><option value="1">2026-2027 AW</option></select></div>`);
    await page.addScriptTag({ path: require('path').join(__dirname, '../extension/src/buyma-fill.js') });
    const v = await page.evaluate(async () => {
      document.getElementById('s').value = '1';
      const rep = await RakuBuymaFill.fillBuymaAll(document, { categoryByPopup: true, colors: [], sizes: [], tagText: '' });
      return { text: document.getElementById('s').selectedOptions[0].textContent, filled: rep.filled };
    });
    assert.equal(v.text, '設定なし');
  } finally {
    await browser.close();
  }
});
