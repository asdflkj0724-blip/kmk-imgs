/*
 * メルカリのページの目印（データだけ。プログラムは入れない）。
 * 画面が変わったときは、ここを直すか、設定画面の「目印の上書き」に同じ形の JSON を入れる
 * （拡張機能を作り直さずに直せる）。
 *
 * ※ 出品画面の目印は、2026年12月に保存した本物の「商品の出品」画面と「商品の情報を編集」画面で確かめたもの。商品ページの目印は未確認（見本は手で再現）。
 */
(function (root) {
  'use strict';

  const FIELDS = {
    version: 1,
    sell: {
      // ※ 2026年12月に保存した「商品の出品」「商品の情報を編集」画面で確かめた目印（2つは同じ作り）
      title: { selectors: ['input[name="name"]', '[data-testid="input-name"] input'], headings: ['商品名'] },
      description: { selectors: ['textarea[name="description"]'], headings: ['商品の説明'] },
      price: { selectors: ['input[name="price"]', '[data-testid="price-text-input"]'], headings: ['販売価格'] },
      shippingPayer: { selectors: ['select[name="shippingPayer"]'], headings: ['配送料の負担'] },
      shipFrom: { selectors: ['select[name="shippingFromArea"]'], headings: ['発送元の地域'] },
      daysToShip: { selectors: ['select[name="shippingDuration"]'], headings: ['発送までの日数'] },
      // 以下の3つは、押すと別の画面（/sell/categories など）が開いて選ぶ作り。今の値は文字で出ている
      category: { items: '[data-testid="sell-category"] [role="listitem"]', headings: ['カテゴリー'] },
      condition: { display: '[data-testid="item-condition"]', headings: ['商品の状態'] },
      shippingMethod: { display: '[data-testid="shipping-method-link"]', headings: ['配送の方法'] },
      // ブランドは、カテゴリーによって出る（本などでは出ない）。作りは未確認のため見出しで探す
      brand: { selectors: ['input[name="brand"]'], headings: ['ブランド'] },
      images: { selectors: ['input[data-testid="photo-upload"]', 'input[type="file"][accept*="image"]'], headings: ['出品画像'] },
      /** 写真がもう入っているかを見る目印 */
      imagePreviews: ['[data-testid="photo-thumbnail"]', '[data-testid^="image-list-item-"]'],
      /** 編集画面の写真 */
      photoImages: '[data-testid="photo-thumbnail"] img',
      /** メルカリの「AI出品サポート」の切り替え（オンだと写真から商品名などを書き換えることがある。押さずに見るだけ） */
      aiToggle: '[data-testid="ai-listing-toggle"] [role="switch"]',
      /** 「商品の状態」を選ぶ画面（/sell/conditions）の1行ずつ。2026年12月に保存した本物の画面で確かめたもの */
      conditionRows: '[data-testid^="condition-"][data-testid$="-row"]',
      /** 「カテゴリー」を選ぶ画面（/sell/categories。1段ずつ選ぶ）の1行ずつ。いちばん上の段は本物の画面で確かめたもの */
      categoryRows: 'a[data-location^="listing_category_select:category_list"]',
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
