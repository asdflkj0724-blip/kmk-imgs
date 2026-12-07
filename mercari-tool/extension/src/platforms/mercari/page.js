/*
 * メルカリのページの中で動く部分（ボタンを押したときだけ、そのタブに入れて動かす）。
 *
 * readItem：自分の出品ページから、出品データと写真のURLを読む（画面に出ている内容だけ。通信はしない）
 * fill    ：出品画面に1件分を入れる
 *
 * 守ること
 * - ボタンを押したときに、開いている画面に1件分を入れるだけ
 * - すでに入っている欄・選ばれている項目は変えない
 * - 「出品する」「下書きに保存」などのボタンは一切押さない
 * - 名前がはっきり合わないもの（カテゴリー・配送の方法など）は、勝手に選ばずに知らせる
 */
(function (root) {
  'use strict';

  const F = root.FrimaForm;
  const M = root.FrimaMercariFields;

  function cfgOf(overrides) {
    return M.merge(M.FIELDS, overrides || null);
  }

  // ---------------------------------------------------------------- 読み取り

  function jsonLdProduct(doc) {
    for (const s of doc.querySelectorAll('script[type="application/ld+json"]')) {
      let data;
      try {
        data = JSON.parse(s.textContent);
      } catch (e) {
        continue;
      }
      const list = Array.isArray(data) ? data : data && data['@graph'] ? data['@graph'] : [data];
      const p = list.find((x) => x && /Product/.test([].concat(x['@type'] || []).join(' ')));
      if (p) return p;
    }
    return null;
  }

  function textOf(el) {
    if (!el) return '';
    const t = el.innerText !== undefined && el.innerText !== '' ? el.innerText : el.textContent;
    return String(t || '').replace(/ /g, ' ').trim();
  }

  function firstText(doc, selectors) {
    for (const s of selectors || []) {
      const el = doc.querySelector(s);
      const t = textOf(el);
      if (t) return t;
    }
    return '';
  }

  /** 「見出し｜値」の行から、値の部分を読む（値がリンクの並びなら、その並びを返す） */
  function rowValue(doc, headings) {
    for (const h of F.headingCandidates(doc, headings)) {
      let row = h.parentElement;
      for (let depth = 0; depth < 3 && row; depth++, row = row.parentElement) {
        const parts = Array.from(row.children).filter((c) => c !== h && !c.contains(h));
        const links = parts.flatMap((c) => Array.from(c.querySelectorAll('a'))).map(textOf).filter(Boolean);
        const text = parts.map(textOf).filter(Boolean).join(' ').trim();
        if (text) return { text, links };
      }
    }
    return { text: '', links: [] };
  }

  /** メルカリの写真URLを、いちばん大きい写真のURLにそろえる */
  function photoUrl(u, host) {
    if (!u || !String(u).includes(host)) return '';
    // 商品の写真（…/photos/m123_1.jpg）だけを使う。アイコンや広告の画像は使わない
    const m = String(u).match(/photos\/(m\d+_\d+)\.(jpg|jpeg|png|webp)/i);
    return m ? `https://${host}/item/detail/orig/photos/${m[1]}.jpg` : '';
  }

  function photoOrder(u) {
    const m = u.match(/_(\d+)\.\w+$/);
    return m ? Number(m[1]) : 999;
  }

  function readItem(doc, overrides) {
    const cfg = cfgOf(overrides).item;
    const ld = jsonLdProduct(doc) || {};
    const offers = [].concat(ld.offers || [])[0] || {};
    const brandLd = ld.brand && (typeof ld.brand === 'string' ? ld.brand : ld.brand.name);

    const rows = {};
    for (const [k, hs] of Object.entries(cfg.rows)) rows[k] = rowValue(doc, hs);

    const images = [];
    const add = (u) => {
      const p = photoUrl(u, cfg.imageHost);
      if (p && !images.includes(p)) images.push(p);
    };
    [].concat(ld.image || []).forEach((x) => add(typeof x === 'string' ? x : x && x.url));
    doc.querySelectorAll('img, source').forEach((img) => {
      add(img.getAttribute('src'));
      (img.getAttribute('srcset') || '').split(',').forEach((s) => add(s.trim().split(/\s+/)[0]));
    });
    images.sort((a, b) => photoOrder(a) - photoOrder(b));

    const buttons = Array.from(doc.querySelectorAll('button, a, [role=button]')).map((b) => F.norm(b.textContent));
    const isOwn = cfg.ownMarkers.some((m) => buttons.some((t) => t.includes(F.norm(m))));

    const price = offers.price !== undefined ? offers.price : firstText(doc, cfg.selectors.price);
    const category = rows.category.links.length ? rows.category.links : rows.category.text ? rows.category.text.split(/\s*[>＞]\s*|\s+/) : [];

    return {
      isOwn,
      item: {
        title: ld.name || firstText(doc, cfg.selectors.title),
        description: ld.description || firstText(doc, cfg.selectors.description),
        price: price,
        brand: brandLd || rows.brand.text,
        category,
        condition: rows.condition.text,
        shippingPayer: rows.shippingPayer.text,
        shippingMethod: rows.shippingMethod.text,
        shipFrom: rows.shipFrom.text,
        daysToShip: rows.daysToShip.text,
        sourceUrl: doc.location ? doc.location.href.split('?')[0] : '',
      },
      images: images.slice(0, 20),
    };
  }

  // ---------------------------------------------------------------- 入力

  const TEXT_KEYS = [
    ['title', '商品名'],
    ['description', '商品の説明'],
    ['price', '販売価格'],
  ];
  const CHOICE_KEYS = [
    ['condition', '商品の状態'],
    ['shippingPayer', '配送料の負担'],
    ['shippingMethod', '配送の方法'],
    ['shipFrom', '発送元の地域'],
    ['daysToShip', '発送までの日数'],
  ];

  function fillText(doc, spec, key, label, value, report, all) {
    if (value === null || value === undefined || String(value).trim() === '') return;
    const el = F.findControl(doc, spec, F.TEXT_SELECTOR, all);
    if (!el) return report.manual.push(`${label}：${value}`);
    if (String(el.value || '').trim() !== '') return report.skipped.push(label);
    F.setValue(el, value);
    report.filled.push(label);
  }

  function fillChoice(doc, spec, label, value, report, all) {
    if (!value) return;
    const select = F.findControl(doc, spec, 'select', all);
    if (select) {
      if (F.hasSelection(select)) return report.skipped.push(label);
      if (F.chooseSelect(select, value)) return report.filled.push(label);
      return report.manual.push(`${label}：「${value}」を選んでください（選択肢に同じ名前がありませんでした）`);
    }
    // ラジオボタンの組
    const radio = F.findControl(doc, { headings: spec.headings }, 'input[type=radio]', all);
    if (radio) {
      const group = radio.closest('fieldset, [role=radiogroup]') || radio.parentElement.parentElement || radio.parentElement;
      if (group.querySelector('input[type=radio]:checked')) return report.skipped.push(label);
      if (F.chooseRadio(group, value)) return report.filled.push(label);
    }
    report.manual.push(`${label}：「${value}」を選んでください`);
  }

  function fillImages(doc, cfg, images, report, all) {
    if (!images || !images.length) return;
    const input = F.findControl(doc, cfg.images, 'input[type=file]', all);
    if (!input) return report.manual.push(`写真：${images.length}枚を手で追加してください（ダウンロードは拡張機能の画面から）`);
    const existing = cfg.imagePreviews.some((s) => {
      try {
        return doc.querySelector(s);
      } catch (e) {
        return false;
      }
    });
    if (existing) return report.skipped.push('写真');
    const n = F.setFiles(input, images.slice(0, 20));
    report.filled.push(`写真（${n}枚）`);
  }

  /**
   * 出品画面に1件分を入れる。
   * values：出品データ（FrimaItem.normalize の形）
   * images：[{ base64, name, type }]
   */
  function fill(doc, values, images, overrides) {
    const cfg = cfgOf(overrides).sell;
    const report = { filled: [], skipped: [], manual: [] };
    // すべての項目の見出し（別の項目の欄を間違って使わないため）
    const all = Object.values(cfg).flatMap((v) => (v && v.headings) || []);
    fillImages(doc, cfg, images, report, all);
    for (const [key, label] of TEXT_KEYS) fillText(doc, cfg[key], key, label, values[key], report, all);

    // カテゴリー・ブランドは、メルカリでは別の画面で選ぶ作りのことが多い。選ぶ欄がふつうの選択欄のときだけ入れる
    const cat = (values.category || []).join(' > ');
    if (cat) {
      const sel = F.findControl(doc, cfg.category, 'select', all);
      if (sel && !F.hasSelection(sel) && F.chooseSelect(sel, values.category[values.category.length - 1])) report.filled.push('カテゴリー');
      else report.manual.push(`カテゴリー：${cat}`);
    }
    if (values.brand) fillText(doc, cfg.brand, 'brand', 'ブランド', values.brand, report, all);
    for (const [key, label] of CHOICE_KEYS) fillChoice(doc, cfg[key], label, values[key], report, all);
    // fillText は見つからないとき「手で入れる」に回す。ブランドは手で選ぶ形にそろえる
    report.manual = report.manual.map((m) => (m.startsWith('ブランド：') ? `ブランド：「${values.brand}」を選んでください` : m));

    const lines = [];
    if (report.filled.length) lines.push(`入れました：${report.filled.join('・')}`);
    if (report.skipped.length) lines.push(`すでに入っていたので変えていません：${report.skipped.join('・')}`);
    if (report.manual.length) lines.push('', '手で選んでください：', ...report.manual.map((m) => '・' + m));
    lines.push('', '内容を確かめてから、『出品する』はご自身で押してください。');
    F.showBanner(doc, lines, !report.filled.length);
    return report;
  }

  // ---------------------------------------------------------------- 編集画面から読む

  /** 「カテゴリーを選択する」のような、まだ選んでいないときの文字 */
  const PLACEHOLDER = /選択する|選択してください|選んでください|未選択|^-+$/;

  function controlValue(el) {
    if (!el) return '';
    if (el.tagName === 'SELECT') return F.hasSelection(el) ? el.options[el.selectedIndex].textContent.trim() : '';
    return String(el.value || '').trim();
  }

  /**
   * 出品済みの商品の「編集」画面から読む（入力欄に入っている今の内容を、そのまま読む）。
   * 開けるのは出品した本人だけなので、自分の出品として扱う。
   */
  function readEditForm(doc, overrides) {
    const cfg = cfgOf(overrides).sell;
    const host = cfgOf(overrides).item.imageHost;
    const all = Object.values(cfg).flatMap((v) => (v && v.headings) || []);
    const item = {};
    for (const [key] of TEXT_KEYS) item[key] = controlValue(F.findControl(doc, cfg[key], F.TEXT_SELECTOR, all));
    for (const [key] of CHOICE_KEYS) {
      let v = controlValue(F.findControl(doc, cfg[key], 'select', all));
      if (!v) {
        const radio = F.findControl(doc, { headings: cfg[key].headings }, 'input[type=radio]', all);
        const group = radio && (radio.closest('fieldset, [role=radiogroup]') || radio.parentElement.parentElement);
        const on = group && group.querySelector('input[type=radio]:checked');
        if (on) v = ((on.closest('label') || {}).textContent || on.value || '').trim();
      }
      if (!v) v = rowValue(doc, cfg[key].headings).text;
      item[key] = PLACEHOLDER.test(v) ? '' : v;
    }
    // カテゴリー・ブランドは、別の画面で選んだ結果が文字で出ている
    const cat = controlValue(F.findControl(doc, cfg.category, 'select', all)) || rowValue(doc, cfg.category.headings).text;
    item.category = PLACEHOLDER.test(cat) ? [] : cat.split(/\s*[>＞]\s*/).filter(Boolean);
    const brand = controlValue(F.findControl(doc, cfg.brand, F.TEXT_SELECTOR, all)) || rowValue(doc, cfg.brand.headings).text;
    item.brand = PLACEHOLDER.test(brand) ? '' : brand;

    const images = [];
    doc.querySelectorAll('img').forEach((img) => {
      const p = photoUrl(img.getAttribute('src'), host);
      if (p && !images.includes(p)) images.push(p);
    });
    images.sort((a, b) => photoOrder(a) - photoOrder(b));
    return { isOwn: true, item, images: images.slice(0, 20) };
  }

  const api = { readItem, readEditForm, fill, photoUrl, jsonLdProduct };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.FrimaMercariPage = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
