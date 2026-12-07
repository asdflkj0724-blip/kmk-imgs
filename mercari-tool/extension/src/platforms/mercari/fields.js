/*
 * メルカリのページの目印（データだけ。プログラムは入れない）。
 * 画面が変わったときは、ここを直すか、設定画面の「目印の上書き」に同じ形の JSON を入れる
 * （拡張機能を作り直さずに直せる）。
 *
 * ※ selectors は、本物の画面を保存した HTML をいただいてから確かめて直す（今は見出しの文字で探すのが主）。
 */
(function (root) {
  'use strict';

  const FIELDS = {
    version: 1,
    sell: {
      title: { selectors: ['input[name="name"]'], headings: ['商品名'] },
      description: { selectors: ['textarea[name="description"]'], headings: ['商品の説明'] },
      price: { selectors: ['input[name="price"]'], headings: ['販売価格'] },
      condition: { selectors: ['select[name="itemCondition"]'], headings: ['商品の状態'] },
      shippingPayer: { selectors: ['select[name="shippingPayer"]'], headings: ['配送料の負担'] },
      shippingMethod: { selectors: ['select[name="shippingMethod"]'], headings: ['配送の方法'] },
      shipFrom: { selectors: ['select[name="shippingFromArea"]'], headings: ['発送元の地域'] },
      daysToShip: { selectors: ['select[name="shippingDuration"]'], headings: ['発送までの日数'] },
      category: { selectors: ['select[name="category"]'], headings: ['カテゴリー'] },
      brand: { selectors: ['input[name="brand"]'], headings: ['ブランド'] },
      images: { selectors: ['input[type="file"][accept*="image"]', 'input[type="file"]'], headings: ['出品画像', '商品画像'] },
      /** 写真がもう入っているかを見る目印 */
      imagePreviews: ['[data-testid="image-preview"] img', 'img[src^="blob:"]'],
    },
    item: {
      /** 自分の出品のときだけ出るボタンの文字 */
      ownMarkers: ['商品の編集', '出品を一時停止する', '出品を再開する'],
      selectors: {
        title: ['[data-testid="name"] h1', '[data-testid="name"]', 'h1'],
        price: ['[data-testid="price"]'],
        description: ['[data-testid="description"]', 'pre[data-testid="description"]'],
      },
      rows: {
        category: ['カテゴリー'],
        brand: ['ブランド'],
        condition: ['商品の状態'],
        shippingPayer: ['配送料の負担'],
        shippingMethod: ['配送の方法'],
        shipFrom: ['発送元の地域'],
        daysToShip: ['発送までの日数'],
      },
      imageHost: 'static.mercdn.net',
    },
  };

  /** 上書き（JSON）を、元の目印に重ねる（入っている項目だけ置き換える） */
  function merge(base, over) {
    if (!over || typeof over !== 'object' || Array.isArray(over)) return base;
    const out = Array.isArray(base) ? base.slice() : Object.assign({}, base);
    for (const [k, v] of Object.entries(over)) {
      out[k] = v && typeof v === 'object' && !Array.isArray(v) && base && typeof base[k] === 'object' ? merge(base[k], v) : v;
    }
    return out;
  }

  const api = { FIELDS, merge };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.FrimaMercariFields = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
