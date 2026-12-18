/*
 * メルカリの出品画面（jp.mercari.com/sell/create）に、作った出品データを1件分入れる
 * （「メルカリに反映」ボタンを押したときだけ動く）。
 *
 * 守ること
 * - ボタンを押したときに、開いている画面に1件分を入れるだけ
 * - すでに入っている欄は変えない（自分で入れた内容を消さない）
 * - 「出品する」「下書きに保存する」などのボタンは一切押さない
 * - カテゴリ・配送の方法は別の画面で選ぶ作りなので、自動では選ばずに案内する
 *
 * メルカリの画面の作りは変わることがあるため、決まった名前（name・data-testid）だけに頼らず、
 * 見出しの文字（「商品名」「商品の説明」など）からも欄を探す。画面の一部が shadow DOM の中にあっても探す。
 */
(function (root) {
  'use strict';

  const MAX_IMAGES = 20;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function norm(s) {
    return String(s || '')
      .normalize('NFKC')
      .replace(/[\s　]+/g, '')
      .replace(/[()（）〜~、,]/g, '')
      .toLowerCase();
  }

  /** shadow DOM の中も含めて、条件に合う要素を全部集める */
  function deepAll(node, selector, out) {
    out = out || [];
    if (!node) return out;
    if (node.querySelectorAll) {
      for (const el of node.querySelectorAll(selector)) out.push(el);
      for (const el of node.querySelectorAll('*')) if (el.shadowRoot) deepAll(el.shadowRoot, selector, out);
    }
    return out;
  }

  function isUsable(el) {
    if (!el || el.disabled || el.readOnly) return false;
    const style = el.ownerDocument.defaultView.getComputedStyle(el);
    return style.display !== 'none' && style.visibility !== 'hidden';
  }

  /** 見出しの文字（「必須」「任意」などの添え書きは除く） */
  function labelText(el) {
    const clone = el.cloneNode(true);
    if (clone.querySelectorAll) clone.querySelectorAll('input, textarea, select, option, button').forEach((n) => n.remove());
    return (clone.textContent || '').replace(/[\s　]+/g, '').replace(/必須|任意|[*＊※]/g, '');
  }

  const FIELD = 'input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=file]):not([type=button]):not([type=submit]), textarea, select';

  /**
   * 欄を探す：①name・data-testid ②見出しの文字（label の for、または見出しの後ろのいちばん近い欄）
   */
  function findField(doc, spec) {
    for (const sel of spec.selectors || []) {
      const el = deepAll(doc, sel).find(isUsable);
      if (el) return el;
    }
    const wants = spec.labels.map((x) => x.replace(/[\s　]+/g, ''));
    const heads = deepAll(doc, 'label, legend, h2, h3, h4, p, span, div, dt, th');
    for (const exact of [true, false]) {
      for (const h of heads) {
        if (h.children.length > 6) continue;
        if (h.tagName !== 'LABEL' && h.querySelector(FIELD)) continue;
        const t = labelText(h);
        if (!t || t.length > 20) continue;
        if ((spec.exclude || []).some((x) => t.includes(x))) continue;
        if (!wants.some((w) => (exact ? t === w : t.startsWith(w)))) continue;
        const f = fieldNear(h, spec.tags);
        if (f && isUsable(f)) return f;
      }
    }
    return null;
  }

  function fieldNear(heading, tags) {
    const ok = (el) => !tags || tags.includes(el.tagName);
    const forId = heading.getAttribute && heading.getAttribute('for');
    if (forId) {
      const r = heading.getRootNode();
      const el = r.getElementById ? r.getElementById(forId) : null;
      if (el && el.matches(FIELD) && ok(el)) return el;
    }
    let node = heading;
    for (let depth = 0; depth < 5 && node.parentElement; depth++) {
      node = node.parentElement;
      const f = deepAll(node, FIELD).find((x) => ok(x) && heading.compareDocumentPosition(x) & Node.DOCUMENT_POSITION_FOLLOWING);
      if (f) return f;
    }
    return null;
  }

  /** React などの画面でも反映されるよう、元の仕組みで値を入れてイベントを出す */
  function setValue(el, value) {
    const win = el.ownerDocument.defaultView;
    const proto =
      el.tagName === 'TEXTAREA' ? win.HTMLTextAreaElement.prototype : el.tagName === 'SELECT' ? win.HTMLSelectElement.prototype : win.HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, String(value));
    el.dispatchEvent(new win.Event('input', { bubbles: true, composed: true }));
    el.dispatchEvent(new win.Event('change', { bubbles: true, composed: true }));
    el.dispatchEvent(new win.Event('blur', { bubbles: true, composed: true }));
  }

  /** 選択肢を、文字のゆれ（全角・半角、かっこ、～ など）を気にせず探す */
  function findOption(select, want) {
    const w = norm(want);
    if (!w) return null;
    const opts = Array.from(select.options).filter((o) => o.value !== '' && !o.disabled);
    return opts.find((o) => norm(o.textContent) === w) || opts.find((o) => norm(o.textContent).startsWith(w)) || opts.find((o) => w.startsWith(norm(o.textContent)) && norm(o.textContent).length >= 2) || null;
  }

  function selectIsEmpty(select) {
    const o = select.options[select.selectedIndex];
    return !o || o.value === '' || /選択してください|^-+$/.test((o.textContent || '').trim());
  }

  const TEXTS = [
    { key: 'title', name: '商品名', labels: ['商品名'], exclude: ['説明'], selectors: ['input[name="name"]', '[data-testid="name"] input', 'input[data-testid="name"]'], tags: ['INPUT'] },
    { key: 'description', name: '商品の説明', labels: ['商品の説明'], selectors: ['textarea[name="description"]', '[data-testid="description"] textarea', 'textarea[data-testid="description"]'], tags: ['TEXTAREA'] },
    { key: 'price', name: '販売価格', labels: ['販売価格'], exclude: ['手数料', '利益'], selectors: ['input[name="price"]', '[data-testid="price-input"] input', 'input[data-testid="price-input"]'], tags: ['INPUT'] },
  ];

  const SELECTS = [
    { key: 'condition', name: '商品の状態', labels: ['商品の状態'], selectors: ['select[name="itemCondition"]', '[data-testid="item-condition"] select'] },
    { key: 'shippingPayer', name: '配送料の負担', labels: ['配送料の負担'], selectors: ['select[name="shippingPayer"]', '[data-testid="shipping-payer"] select'] },
    { key: 'shippingFrom', name: '発送元の地域', labels: ['発送元の地域'], selectors: ['select[name="shippingFromArea"]', '[data-testid="shipping-from-area"] select'] },
    { key: 'shippingDays', name: '発送までの日数', labels: ['発送までの日数'], selectors: ['select[name="shippingDuration"]', '[data-testid="shipping-duration"] select'] },
  ];

  function fillTexts(doc, values, report) {
    for (const spec of TEXTS) {
      const v = values[spec.key];
      if (!v) continue;
      const el = findField(doc, spec);
      if (!el) {
        report.missing.push(spec.name);
        continue;
      }
      if (String(el.value || '').trim()) {
        report.skipped.push(spec.name);
        continue;
      }
      el.focus && el.focus();
      setValue(el, v);
      report.filled.push(spec.name);
    }
  }

  /** 選ぶ欄：select ならその中から、ラジオボタンの並びならその中から選ぶ */
  function fillChoices(doc, values, report) {
    for (const spec of SELECTS) {
      const want = values[spec.key];
      if (!want) continue;
      const el = findField(doc, { ...spec, tags: ['SELECT'] });
      if (el) {
        if (!selectIsEmpty(el)) {
          report.skipped.push(spec.name);
          continue;
        }
        const o = findOption(el, want);
        if (!o) {
          report.notes.push(`${spec.name}：「${want}」が選択肢にないので、ご自身で選んでください。`);
          continue;
        }
        setValue(el, o.value);
        report.filled.push(spec.name);
        continue;
      }
      if (pickRadio(doc, spec, want, report)) continue;
      report.missing.push(`${spec.name}（${want}）`);
    }
  }

  function pickRadio(doc, spec, want, report) {
    const w = norm(want);
    const radios = deepAll(doc, 'input[type=radio]').filter(isUsable);
    const hit = radios.find((r) => {
      const lab = r.closest('label') || (r.id && r.getRootNode().querySelector && r.getRootNode().querySelector(`label[for="${r.id}"]`));
      return lab && norm(lab.textContent) === w;
    });
    if (!hit) return false;
    const group = radios.filter((r) => r.name && r.name === hit.name);
    if (group.some((r) => r.checked)) {
      report.skipped.push(spec.name);
      return true;
    }
    hit.click();
    report.filled.push(spec.name);
    return true;
  }

  // ---- 商品画像 ----
  function base64ToBytes(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  async function uploadImages(doc, images, report) {
    if (!images || !images.length) return;
    const input = deepAll(doc, 'input[type=file]').find((x) => !x.accept || /image/.test(x.accept));
    if (!input) {
      report.missing.push('商品画像');
      return;
    }
    // 同じ画面で2回押したときに、画像が2重に入らないようにする
    if (doc.documentElement.dataset.rakuMercariImages === '1') {
      report.skipped.push('商品画像');
      return;
    }
    const win = doc.defaultView;
    const dt = new win.DataTransfer();
    for (const img of images.slice(0, MAX_IMAGES)) {
      dt.items.add(new win.File([base64ToBytes(img.base64)], img.name, { type: img.type || 'image/jpeg' }));
    }
    input.files = dt.files;
    input.dispatchEvent(new win.Event('input', { bubbles: true, composed: true }));
    input.dispatchEvent(new win.Event('change', { bubbles: true, composed: true }));
    doc.documentElement.dataset.rakuMercariImages = '1';
    report.filled.push(`商品画像（${dt.files.length}枚）`);
    await sleep(300);
  }

  // ---- お知らせ ----
  function showBanner(doc, lines, isError) {
    let el = doc.getElementById('rakushuppin-banner');
    if (!el) {
      el = doc.createElement('div');
      el.id = 'rakushuppin-banner';
      el.style.cssText =
        'position:fixed;top:12px;right:12px;z-index:2147483647;max-width:420px;max-height:70vh;overflow:auto;padding:12px 16px;border-radius:8px;' +
        'font:14px/1.6 system-ui,sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.2);white-space:pre-line;';
      const close = doc.createElement('button');
      close.textContent = '×';
      close.setAttribute('aria-label', '閉じる');
      close.style.cssText = 'float:right;margin-left:8px;border:0;background:none;font-size:16px;cursor:pointer;color:inherit;';
      close.addEventListener('click', () => el.remove());
      el.appendChild(close);
      el.appendChild(doc.createElement('span'));
      doc.body.appendChild(el);
    }
    el.style.background = isError ? '#fde8e8' : '#e8f5ee';
    el.style.color = isError ? '#8a1c1c' : '#14532d';
    el.lastChild.textContent = lines.join('\n');
  }

  function bannerLines(report) {
    const lines = [];
    if (report.filled.length) lines.push('ラク出品：' + report.filled.join('・') + ' を入れました。');
    if (report.skipped.length) lines.push('すでに入っていたので、そのままにした欄：' + report.skipped.join('・'));
    if (report.missing.length) lines.push('見つからなかった欄：' + report.missing.join('・') + '（ご自身で入れてください）');
    lines.push(...report.notes);
    lines.push('内容を確かめてから、「出品する」はご自身で押してください。');
    return lines;
  }

  /** 全部入れる：文字の欄 → 選ぶ欄 → 画像。カテゴリと配送の方法は案内だけ */
  async function fillMercariAll(doc, values) {
    const report = { filled: [], skipped: [], missing: [], notes: [] };
    showBanner(doc, ['ラク出品：入力しています…'], false);
    try {
      await uploadImages(doc, values.images, report);
    } catch (e) {
      report.notes.push('画像を入れられませんでした。画像 ZIP を使ってご自身で入れてください。');
    }
    fillTexts(doc, values, report);
    fillChoices(doc, values, report);
    if (values.category) report.notes.push(`カテゴリはご自身で選んでください（候補：${values.category}）。`);
    if (values.shippingMethod) report.notes.push(`配送の方法はご自身で選んでください（目安：${values.shippingMethod}）。`);
    showBanner(doc, bannerLines(report), !report.filled.length);
    return report;
  }

  /**
   * 出品画面の作りを調べる（自動入力を直すための下調べ。値は何も変えず、入っている内容も読まない）。
   * 見出しの文字・欄の種類と名前・選択肢・ボタンの文字だけを集める。
   */
  function inspectMercari(doc) {
    const t = (el) => (el ? (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80) : '');
    const attrs = (el) => ({
      tag: el.tagName.toLowerCase(),
      type: el.getAttribute('type') || '',
      name: el.getAttribute('name') || '',
      id: el.id || '',
      testid: el.getAttribute('data-testid') || '',
      aria: el.getAttribute('aria-label') || '',
      placeholder: el.getAttribute('placeholder') || '',
      inShadow: el.getRootNode() !== doc,
      near: t(el.closest('section, fieldset, [data-testid], div')).slice(0, 60),
    });
    return {
      url: doc.location ? doc.location.origin + doc.location.pathname : '',
      at: new Date().toISOString(),
      headings: deepAll(doc, 'label, legend, h1, h2, h3, h4')
        .map(t)
        .filter((x) => x && x.length <= 40)
        .slice(0, 120),
      fields: deepAll(doc, 'input, textarea').filter((x) => x.type !== 'hidden').map(attrs).slice(0, 80),
      selects: deepAll(doc, 'select').map((s) => ({ ...attrs(s), options: Array.from(s.options).map((o) => t(o)).slice(0, 60) })),
      buttons: deepAll(doc, 'button, a[href^="/sell"], [role=button]').map((b) => ({ text: t(b).slice(0, 40), testid: b.getAttribute('data-testid') || '', href: b.getAttribute('href') || '' })).slice(0, 80),
      customTags: Array.from(new Set(deepAll(doc, '*').map((e) => e.tagName.toLowerCase()).filter((n) => n.includes('-')))).slice(0, 60),
    };
  }

  const api = { fillMercariAll, inspectMercari, showBanner, findOption, norm, deepAll };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.RakuMercariFill = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
