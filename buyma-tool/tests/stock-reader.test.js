// 在庫チェックの読み取り（stock-reader.js）のテスト。見本ページは作り物（本物の商品ページは入れない）。
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const SR = require('../extension/src/stock-reader.js');

const READER = fs.readFileSync(path.join(__dirname, '../extension/src/stock-reader.js'), 'utf8');
const FIXTURE = fs.readFileSync(path.join(__dirname, 'fixtures/stock-taobao.html'), 'utf8');
const URL_ = 'https://item.taobao.com/item.htm?spm=a1z10.abc&id=1000000001&ns=1';

async function inBrowser(html, fn) {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.route('**/*', (route) =>
      route.request().url() === URL_ ? route.fulfill({ contentType: 'text/html; charset=utf-8', body: html }) : route.abort()
    );
    await page.goto(URL_);
    await page.addScriptTag({ content: READER });
    return await page.evaluate(fn);
  } finally {
    await browser.close();
  }
}

test('ページの元データから、全部の組み合わせの在庫を読む（翻訳後の名前も、番号で結びつける）', async () => {
  const r = await inBrowser(FIXTURE, () => BuymaStockReader.readStock(document, location.href));
  assert.equal(r.ok, true);
  assert.equal(r.source, 'taobao');
  assert.equal(r.itemId, '1000000001');
  assert.equal(r.url, 'https://item.taobao.com/item.htm?id=1000000001'); // 追跡用の文字は外す
  assert.equal(r.title, 'テスト用ダウンジャケット');
  assert.equal(r.itemQuantity, 200);
  const colors = r.props[0].values;
  assert.deepEqual(
    colors.map((v) => [v.vid, v.name, v.displayName]),
    [
      ['28341', '黑色现货', 'ブラック在庫あり'],
      ['28320', '白色', 'ホワイト'],
      ['90001', '灰色（预售）', 'グレー（予約受付中）'],
    ]
  );
  assert.equal(colors[0].image, 'https://img.example.test/black.jpg');
  const q = Object.fromEntries(r.skus.map((s) => [s.propPath, s.quantity]));
  assert.equal(q['1627207:28341;20509:28314'], 79);
  assert.equal(q['1627207:28341;20509:28315'], 0);
  // 数が書かれていない組み合わせは「判断できない」（null）。「有货」の文字だけで在庫ありにしない
  assert.equal(q['1627207:28320;20509:28315'], null);
  assert.equal(r.skus.length, 6);
});

test('script が消されていても、ページの変数から写した元データで読める', async () => {
  const r = await inBrowser(FIXTURE, () => {
    const text = BuymaStockReader.pageDataText();
    for (const s of document.querySelectorAll('script:not([src])')) s.remove();
    const before = BuymaStockReader.readStock(document, location.href);
    const after = BuymaStockReader.readStock(document, location.href, [text]);
    return { before: before.reason, after: after.ok && after.skus.length };
  });
  assert.deepEqual(r, { before: 'no_data', after: 6 });
});

test('タオバオ・天猫以外では読まない。元データがなければ推測しない', () => {
  assert.equal(SR.detectSource('https://detail.tmall.com/item.htm?id=1'), 'tmall');
  assert.equal(SR.detectSource('https://item.taobao.com/item.htm?id=1'), 'taobao');
  assert.equal(SR.detectSource('https://www.buyma.com/item/1/'), null);
  assert.equal(SR.detectSource('https://taobao.com.example.test/'), null);
  assert.deepEqual(SR.readFromScripts(['var x = {"a":1}'], 'https://example.test/', null), { ok: false, reason: 'not_taobao' });
  assert.equal(SR.readFromScripts(['var x = {"a":1}'], 'https://item.taobao.com/item.htm?id=5', null).reason, 'no_data');
});

test('文字列の中の { } に惑わされずに、元データの範囲を切り出す', () => {
  const s = 'var b = {"t":"a}b{","n":{"x":1}}; foo()';
  assert.equal(SR.sliceObject(s, s.indexOf('{')), '{"t":"a}b{","n":{"x":1}}');
});
