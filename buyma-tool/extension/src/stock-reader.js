/*
 * 在庫チェック：いま開いているタオバオ・天猫の商品ページから、色・サイズの組み合わせごとの在庫数を読む。
 *
 * 守ること
 * - あなたが開いたページの中身を読むだけ。タオバオに追加でアクセスしない・ボタンを押さない・スクロールしない
 * - 在庫の数は、ページに最初から入っている元データ（skuBase・skuCore）から読む。
 *   画面の「押せない」表示は、選んでいる色・サイズによって変わるので使わない
 * - 色・サイズは、タオバオが付けている番号（vid）で見分ける。Chrome の翻訳で表示が日本語になっていても同じ番号
 * - 見つからないときは推測しない（ok: false を返す）
 */
(function (root) {
  'use strict';

  /** 文字列の p 番目の { から、対応する } までを切り出す（文字列の中の { } は数えない） */
  function sliceObject(s, p) {
    let depth = 0;
    let inStr = false;
    let esc = false;
    for (let k = p; k < s.length; k++) {
      const c = s[k];
      if (inStr) {
        if (esc) esc = false;
        else if (c === '\\') esc = true;
        else if (c === '"') inStr = false;
        continue;
      }
      if (c === '"') inStr = true;
      else if (c === '{') depth++;
      else if (c === '}') {
        depth--;
        if (depth === 0) return s.slice(p, k + 1);
      }
    }
    return null;
  }

  /** 入れ子のどこかにある key の値（最初に見つかったもの） */
  function findKey(o, key, depth) {
    if (!o || typeof o !== 'object' || (depth || 0) > 12) return undefined;
    if (!Array.isArray(o) && Object.prototype.hasOwnProperty.call(o, key)) return o[key];
    for (const v of Array.isArray(o) ? o : Object.values(o)) {
      const r = findKey(v, key, (depth || 0) + 1);
      if (r !== undefined) return r;
    }
    return undefined;
  }

  /** ページの script の中から、skuBase と skuCore を含む元データを探す */
  function findPageData(scriptTexts) {
    for (const text of scriptTexts) {
      if (!text || text.indexOf('"skuBase"') < 0 || text.indexOf('"skuCore"') < 0) continue;
      const re = /=\s*\{/g;
      let m;
      while ((m = re.exec(text))) {
        const start = text.indexOf('{', m.index);
        const body = sliceObject(text, start);
        if (!body || body.indexOf('"skuBase"') < 0) continue;
        try {
          const data = JSON.parse(body);
          const skuBase = findKey(data, 'skuBase');
          const skuCore = findKey(data, 'skuCore');
          if (skuBase && skuCore) return { data, skuBase, skuCore };
        } catch (e) {
          // この部分は JSON ではなかった。次を探す
        }
      }
    }
    return null;
  }

  function detectSource(url) {
    try {
      const h = new URL(url).hostname;
      if (/(^|\.)tmall\.(com|hk)$/.test(h)) return 'tmall';
      if (/(^|\.)taobao\.com$/.test(h)) return 'taobao';
    } catch (e) {
      // 下で null
    }
    return null;
  }

  const toInt = (v) => {
    const n = typeof v === 'number' ? v : parseInt(String(v == null ? '' : v).replace(/[^0-9]/g, ''), 10);
    return Number.isFinite(n) && n >= 0 ? n : null;
  };

  /** 画面に出ている名前（翻訳されていれば翻訳後）を vid ごとに集める */
  function displayNames(doc) {
    const out = {};
    if (!doc) return out;
    for (const el of doc.querySelectorAll('[data-vid]')) {
      const vid = el.getAttribute('data-vid');
      if (!vid || out[vid]) continue;
      const t = el.querySelector('[class*="valueItemText"]') || el.querySelector('span[title]');
      const name = ((t && (t.textContent || t.getAttribute('title'))) || '').replace(/\s+/g, ' ').trim();
      if (name) out[vid] = name;
    }
    return out;
  }

  /**
   * 読み取りの本体。ページ（document）でも、テスト用の文字列でも使えるように、script の中身の一覧を受け取る。
   * 返す形：
   *   { ok: true, source, itemId, url, title, props: [{ pid, name, values: [{ vid, name, displayName, image }] }],
   *     skus: [{ skuId, propPath, quantity, text }], itemQuantity }
   *   { ok: false, reason }
   */
  function readFromScripts(scriptTexts, url, doc) {
    const source = detectSource(url);
    if (!source) return { ok: false, reason: 'not_taobao' };
    let itemId = '';
    try {
      itemId = new URL(url).searchParams.get('id') || '';
    } catch (e) {
      itemId = '';
    }
    const found = findPageData(scriptTexts);
    if (!found) return { ok: false, reason: 'no_data', source, itemId };

    const shown = displayNames(doc);
    const props = (found.skuBase.props || []).map((p) => ({
      pid: String(p.pid),
      name: String(p.name || ''),
      values: (p.values || []).map((v) => ({
        vid: String(v.vid),
        name: String(v.name || ''),
        displayName: (shown[String(v.vid)] || String(v.name || '')).slice(0, 200),
        image: v.image ? String(v.image).replace(/^\/\//, 'https://') : '',
      })),
    }));
    const info = found.skuCore.sku2info || {};
    const skus = (found.skuBase.skus || []).map((s) => {
      const i = info[String(s.skuId)] || null;
      return {
        skuId: String(s.skuId),
        propPath: String(s.propPath || ''),
        quantity: i ? toInt(i.quantity) : null,
        text: i ? String(i.quantityText || i.quantityErrorMsg || '') : '',
      };
    });
    const whole = info['0'] || null;
    const item = findKey(found.data, 'item');
    const title = (item && typeof item.title === 'string' && item.title) || (doc && doc.title) || '';
    const id = itemId || (item && item.itemId ? String(item.itemId) : '');
    return {
      ok: true,
      source,
      itemId: id,
      // 広告などの追跡用の文字を外した、商品ページの URL
      url: id ? (source === 'tmall' ? 'https://detail.tmall.com/item.htm?id=' : 'https://item.taobao.com/item.htm?id=') + id : url,
      title: String(title).slice(0, 300),
      props,
      skus,
      itemQuantity: whole ? toInt(whole.quantity) : null,
    };
  }

  /**
   * 拡張機能から、開いているページの中で呼ぶ。
   * extraTexts：ページの script に元データが見つからなかったときに、拡張機能がページの変数から写した元データ（任意）
   */
  function readStock(doc, url, extraTexts) {
    const texts = Array.from(doc.querySelectorAll('script:not([src])')).map((s) => s.textContent || '');
    return readFromScripts(texts.concat(extraTexts || []), url, doc);
  }

  /**
   * ページの変数（window.__ICE_APP_CONTEXT__）に入っている元データを文字にする。
   * script が消されているページのための予備。ページの中（MAIN）で動かし、読むだけで何も変えない。
   */
  function pageDataText() {
    try {
      const v = window.__ICE_APP_CONTEXT__;
      return v ? 'window.__ICE_APP_CONTEXT__ = ' + JSON.stringify(v) : '';
    } catch (e) {
      return '';
    }
  }

  const api = { readStock, readFromScripts, findPageData, sliceObject, detectSource, pageDataText };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.BuymaStockReader = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
