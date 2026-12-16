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
  /** 選ぶ項目。メルカリでは「カテゴリー」「商品の状態」「配送の方法」は別の画面で選ぶ作り（display で今の値を読む） */
  const CHOICE_KEYS = [
    ['category', 'カテゴリー'],
    ['brand', 'ブランド'],
    ['condition', '商品の状態'],
    ['shippingPayer', '配送料の負担'],
    ['shippingMethod', '配送の方法'],
    ['shipFrom', '発送元の地域'],
    ['daysToShip', '発送までの日数'],
  ];

  /** 「カテゴリーを選択する」のような、まだ選んでいないときの文字 */
  const PLACEHOLDER = /選択する|選択してください|選んでください|未選択|^-+$/;
  const NOT_VALUE = /^(変更する|任意|必須|\(任意\)|\(必須\))$/;

  function ownText(el) {
    return Array.from(el.childNodes)
      .filter((n) => n.nodeType === 3)
      .map((n) => n.textContent)
      .join('')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /**
   * 別の画面で選ぶ項目の、今の値（画面に文字で出ている）。
   * spec.display：値が出ている囲み／spec.items：値が並びのとき（カテゴリー）の1つずつ
   */
  function shownValue(doc, spec) {
    if (!spec) return '';
    if (spec.items) {
      const parts = Array.from(doc.querySelectorAll(spec.items)).map(ownText).filter(Boolean);
      return parts.length ? parts.join(' > ') : '';
    }
    const box = spec.display && doc.querySelector(spec.display);
    if (!box) return '';
    const heads = (spec.headings || []).map((x) => x.replace(/\s/g, ''));
    for (const el of box.querySelectorAll('*')) {
      if (el.closest('a, button')) continue; // 「変更する」やキャンペーンの案内（リンク）は値ではない
      const t = ownText(el);
      if (!t || NOT_VALUE.test(t) || heads.includes(t.replace(/\s/g, ''))) continue;
      return PLACEHOLDER.test(t) ? '' : t;
    }
    return '';
  }

  function controlValue(el) {
    if (!el) return '';
    if (el.tagName === 'SELECT') return F.hasSelection(el) ? el.options[el.selectedIndex].textContent.trim() : '';
    return String(el.value || '').trim();
  }

  function fillText(doc, spec, label, value, report, all) {
    if (value === null || value === undefined || String(value).trim() === '') return;
    const el = F.findControl(doc, spec, F.TEXT_SELECTOR, all);
    if (!el) return report.manual.push(`${label}：${value}`);
    if (String(el.value || '').trim() !== '') return report.skipped.push(label);
    F.setValue(el, value);
    report.filled.push(label);
  }

  /** 画面の文字と同じ値か（空白・全角半角・区切りの「>」のまわりの違いは気にしない） */
  function same(a, b) {
    const k = (x) => String(x || '').normalize('NFKC').replace(/\s+/g, '').replace(/＞/g, '>');
    return k(a) === k(b);
  }

  function fillChoice(doc, spec, label, value, report, all) {
    const want = Array.isArray(value) ? value.join(' > ') : value;
    if (!want) return;
    // 別の画面で選ぶ項目：もう選ばれていれば変えない。選ばれていなければ、手で選んでもらう（勝手に別の画面へ移らない）
    // （出品画面では「配送の方法」に最初から「らくらくメルカリ便」が出ているため、違うときは知らせる）
    if (spec.display || spec.items) {
      const shown = shownValue(doc, spec);
      if (shown && same(shown, want)) return report.skipped.push(label);
      if (shown) return report.manual.push(`${label}：今は「${shown}」です。「${want}」に変えてください（「${label}」を押すと選ぶ画面が開きます）`);
      return report.manual.push(`${label}：「${want}」を選んでください（「${label}」を押すと選ぶ画面が開きます）`);
    }
    const select = F.findControl(doc, spec, 'select', all);
    if (select) {
      if (F.hasSelection(select)) return report.skipped.push(label);
      const last = Array.isArray(value) ? value[value.length - 1] : value;
      if (F.chooseSelect(select, last)) return report.filled.push(label);
      return report.manual.push(`${label}：「${want}」を選んでください（選択肢に同じ名前がありませんでした）`);
    }
    const radio = F.findControl(doc, { headings: spec.headings }, 'input[type=radio]', all);
    if (radio) {
      const group = radio.closest('fieldset, [role=radiogroup]') || radio.parentElement.parentElement || radio.parentElement;
      if (group.querySelector('input[type=radio]:checked')) return report.skipped.push(label);
      if (F.chooseRadio(group, want)) return report.filled.push(label);
    }
    report.manual.push(`${label}：「${want}」を選んでください`);
  }

  function fillImages(doc, cfg, images, report, all) {
    if (!images || !images.length) return;
    const input = F.findControl(doc, cfg.images, 'input[type=file]', all);
    if (!input) return report.manual.push(`写真：${images.length}枚を手で追加してください（拡張機能の「写真を保存」で保存できます）`);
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
    const report = { filled: [], skipped: [], manual: [], notes: [] };
    // すべての項目の見出し（別の項目の欄を間違って使わないため）
    const all = Object.values(cfg).flatMap((v) => (v && v.headings) || []);
    fillImages(doc, cfg, images, report, all);
    for (const [key, label] of TEXT_KEYS) fillText(doc, cfg[key], label, values[key], report, all);
    for (const [key, label] of CHOICE_KEYS) {
      if (key === 'brand' && !cfg.brand.display && !cfg.brand.items) {
        // ブランドは文字を入れる欄のときだけ入れる。見つからなければ手で選んでもらう
        if (!values.brand) continue;
        const el = F.findControl(doc, cfg.brand, F.TEXT_SELECTOR, all);
        if (el) fillText(doc, cfg.brand, label, values.brand, report, all);
        else report.manual.push(`ブランド：「${values.brand}」を選んでください`);
        continue;
      }
      fillChoice(doc, cfg[key], label, values[key], report, all);
    }

    // メルカリの「AI出品サポート」がオンだと、写真を入れたあとに商品名・説明・価格が書き換わることがある
    const ai = cfg.aiToggle && doc.querySelector(cfg.aiToggle);
    const aiOn = !!ai && (ai.getAttribute('aria-checked') === 'true' || ai.checked === true);
    if (aiOn && report.filled.some((x) => x.startsWith('写真'))) {
      report.notes.push('メルカリの「AI出品サポート」がオンです。写真から AI が商品名・説明・価格を書き換えることがあります（オフにしておくと安心です）');
      watchOverwrite(doc, values, cfg, all);
    }

    const lines = [];
    if (report.notes.length) lines.push(...report.notes.map((n) => '⚠ ' + n), '');
    if (report.filled.length) lines.push(`入れました：${report.filled.join('・')}`);
    if (report.skipped.length) lines.push(`すでに入っていたので変えていません：${report.skipped.join('・')}`);
    if (report.manual.length) lines.push('', '手で選んでください：', ...report.manual.map((m) => '・' + m));
    lines.push('', '内容を確かめてから、『出品する』はご自身で押してください。');
    F.showBanner(doc, lines, !report.filled.length);
    return report;
  }

  /** 入れたあとしばらく見ていて、別の仕組み（AI など）に書き換えられたら知らせる（入れ直しはしない） */
  function watchOverwrite(doc, values, cfg, all) {
    const win = doc.defaultView;
    if (!win) return;
    const watched = TEXT_KEYS.map(([key, label]) => {
      const el = F.findControl(doc, cfg[key], F.TEXT_SELECTOR, all);
      return el && values[key] !== undefined && values[key] !== null && String(values[key]) !== '' ? { el, label, want: String(el.value) } : null;
    }).filter(Boolean);
    let n = 0;
    const timer = win.setInterval(() => {
      const changed = watched.filter((w) => String(w.el.value) !== w.want).map((w) => w.label);
      if (changed.length) {
        win.clearInterval(timer);
        F.showBanner(doc, [
          `⚠ ${changed.join('・')}が、入れたあとで書き換わりました（メルカリの AI 出品サポートによるものと思われます）。`,
          'コピーした内容に戻したいときは、拡張機能の「出品画面に入力」の前に AI 出品サポートをオフにしてやり直すか、拡張機能の項目ごとのコピーを使ってください。',
          '',
          '内容を確かめてから、『出品する』はご自身で押してください。',
        ], true);
      } else if (++n >= 15) win.clearInterval(timer);
    }, 2000);
  }

  // ---------------------------------------------------------------- 選ぶ画面で印を付ける

  /** 行の名前（行の中で、最初に文字が出てくるところ） */
  function rowName(row) {
    for (const el of [row, ...row.querySelectorAll('*')]) {
      const t = ownText(el);
      if (t) return t;
    }
    return '';
  }

  /**
   * 選ぶ画面（商品の状態・カテゴリー）で、コピー元と同じ行に印を付ける（押すのは本人。ここでは押さない）
   * kind：'condition' | 'category'
   * want：商品の状態の名前、またはカテゴリーの並び（['本・雑誌・漫画', '本', …]）
   * カテゴリーは1段ずつ選ぶ画面なので、その画面にある行のうち、並びのいちばん深いものに印を付ける
   * 戻り値：{ found, name, choices }
   */
  function markChoice(doc, kind, want, overrides) {
    const cfg = cfgOf(overrides).sell;
    const sel = kind === 'category' ? cfg.categoryRows : cfg.conditionRows;
    const rows = Array.from(doc.querySelectorAll(sel || 'a'));
    const names = rows.map(rowName);
    for (const old of doc.querySelectorAll('[data-frima-mark]')) {
      old.style.outline = '';
      old.style.background = '';
      old.removeAttribute('data-frima-mark');
    }
    for (const tag of doc.querySelectorAll('.frima-mark-tag')) tag.remove();
    const path = Array.isArray(want) ? want : [want];
    let row = null;
    let name = '';
    for (let i = path.length - 1; i >= 0 && !row; i--) {
      const k = names.findIndex((n) => same(n, path[i]));
      if (k >= 0) {
        row = rows[k];
        name = names[k];
      }
    }
    if (row) {
      row.setAttribute('data-frima-mark', '1');
      row.style.outline = '4px solid #d63a3a';
      row.style.background = '#fff2f0';
      const tag = doc.createElement('span');
      tag.className = 'frima-mark-tag';
      tag.textContent = '← コピー元はこれ（押して選んでください）';
      tag.style.cssText = 'display:inline-block;margin-left:8px;padding:2px 6px;border-radius:4px;background:#d63a3a;color:#fff;font-size:12px;font-weight:bold;';
      const target = Array.from(row.querySelectorAll('*')).find((el) => ownText(el)) || row;
      target.appendChild(tag);
      if (row.scrollIntoView) row.scrollIntoView({ block: 'center' });
    }
    return { found: !!row, name, choices: names };
  }

  // ---------------------------------------------------------------- 編集画面から読む

  function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.onerror = () => reject(r.error);
      r.readAsDataURL(blob);
    });
  }

  /** 編集画面の写真。メルカリの写真URLなら大きい写真のURL、ページの中の画像データ（data: / blob:）ならその中身 */
  async function editPhotos(doc, cfg, host) {
    let imgs = Array.from(doc.querySelectorAll(cfg.photoImages || 'img'));
    if (!imgs.length) imgs = Array.from(doc.querySelectorAll('img'));
    const out = [];
    for (const img of imgs) {
      const src = img.getAttribute('src') || '';
      let v = photoUrl(src, host);
      if (!v && /^data:image\//.test(src)) v = src;
      if (!v && /^blob:/.test(src)) {
        try {
          v = await blobToDataUrl(await (await fetch(src)).blob());
        } catch (e) {
          v = '';
        }
      }
      // 同じURLは1回だけ。ページの中の画像データは、写真の枠ごとに1枚なのでそのまま使う
      if (v && (v.startsWith('data:') || !out.includes(v))) out.push(v);
      if (out.length >= 20) break;
    }
    return out;
  }

  /**
   * 出品済みの商品の「編集」画面から読む（入力欄に入っている今の内容を、そのまま読む）。
   * 開けるのは出品した本人だけなので、自分の出品として扱う。
   */
  async function readEditForm(doc, overrides) {
    const all0 = cfgOf(overrides);
    const cfg = all0.sell;
    const all = Object.values(cfg).flatMap((v) => (v && v.headings) || []);
    const item = {};
    for (const [key] of TEXT_KEYS) item[key] = controlValue(F.findControl(doc, cfg[key], F.TEXT_SELECTOR, all));
    for (const [key] of CHOICE_KEYS) {
      const spec = cfg[key];
      let v = spec.display || spec.items ? shownValue(doc, spec) : controlValue(F.findControl(doc, spec, key === 'brand' ? F.TEXT_SELECTOR : 'select', all));
      if (!v && !(spec.display || spec.items)) v = rowValue(doc, spec.headings).text;
      item[key] = PLACEHOLDER.test(v) ? '' : v;
    }
    item.category = item.category ? item.category.split(/\s*[>＞]\s*/).filter(Boolean) : [];
    return { isOwn: true, item, images: await editPhotos(doc, cfg, all0.item.imageHost) };
  }

  /** 出品の一覧のページから、商品ID（m＋数字）を、並んでいる順に重ならないように集める */
  // 公開を止めている商品の目印（一覧の札の文字・編集画面のボタン）
  const PAUSED = /公開停止中|出品停止中|一時停止中/;
  const itemIdOf = (a) => ((a.getAttribute('href') || '').match(/\/item\/(m\d{6,})(?:[/?#]|$)/) || [])[1] || '';

  // 一覧の1つの商品の枠：その商品のリンクだけを含む、いちばん外側の入れ物
  function cardOf(a, id) {
    let card = a;
    for (let el = a.parentElement, i = 0; el && el !== a.ownerDocument.body && i < 8; el = el.parentElement, i++) {
      const others = [...el.querySelectorAll('a[href*="/item/m"]')].some((x) => itemIdOf(x) && itemIdOf(x) !== id);
      if (others) break;
      card = el;
    }
    return card;
  }

  /**
   * 「出品した商品」の一覧から、商品IDを並んでいる順に集める。
   * 「公開停止中」の札が付いた商品は paused に分ける（登録しない）。
   */
  function listingScan(doc) {
    const ids = [];
    const paused = [];
    for (const a of doc.querySelectorAll('a[href]')) {
      const id = itemIdOf(a);
      if (!id || ids.includes(id) || paused.includes(id)) continue;
      (PAUSED.test(cardOf(a, id).textContent || '') ? paused : ids).push(id);
    }
    return { ids, paused };
  }
  function listingIds(doc) {
    return listingScan(doc).ids;
  }

  // 編集画面で、公開を止めている商品か（止めていなければ「出品を一時停止する」ボタンがある：本物で確認済み）
  function isPausedEditPage(doc) {
    const buttons = [...doc.querySelectorAll('button')];
    if (buttons.some((b) => /出品を再開/.test(b.textContent || ''))) return true;
    return !doc.querySelector('[data-testid="suspend-button"]') && !!doc.querySelector('[data-testid="delete-button"]');
  }

  /** 編集画面が読み込み終わったか（商品名が入り、写真が出ている） */
  function editFormReady(doc, overrides) {
    const cfg = cfgOf(overrides).sell;
    const name = F.findControl(doc, cfg.title, F.TEXT_SELECTOR, []);
    const hasPhoto = !!doc.querySelector(cfg.photoImages || 'img');
    return { ready: !!(name && String(name.value || '').trim()), hasPhoto, paused: isPausedEditPage(doc) };
  }

  const api = { readItem, readEditForm, fill, markChoice, listingIds, listingScan, editFormReady, photoUrl, jsonLdProduct };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.FrimaMercariPage = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
