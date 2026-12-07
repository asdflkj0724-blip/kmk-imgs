/*
 * ページの中で使う道具（どの販売先でも共通）。BUYMA版の出品画面入力の道具を、汎用の形にしたもの。
 * - 見出しの文字から入力欄を探す（クラス名に頼らないので、画面の見た目が変わっても動きやすい）
 * - React などの画面でも反映されるよう、元の仕組みで値を入れてイベントを出す
 * - ボタン（出品する・下書きに保存など）は押さない
 */
(function (root) {
  'use strict';

  const TEXT_SELECTOR =
    'input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]):not([type=file]):not([type=search]), textarea';

  function norm(s) {
    return String(s || '')
      .normalize('NFKC')
      .replace(/[\s　]+/g, '')
      .replace(/[〜～]/g, '~')
      .toLowerCase();
  }

  /** 見出しの文字（「必須」「任意」などの添え書きは除く） */
  function headingText(el) {
    const clone = el.cloneNode(true);
    clone.querySelectorAll('input, textarea, select, option, button, svg').forEach((n) => n.remove());
    return String(clone.textContent || '')
      .replace(/[\s　]+/g, '')
      .replace(/必須|任意|[*＊※]/g, '');
  }

  function isUsable(el) {
    if (!el || el.disabled || el.readOnly) return false;
    const style = el.ownerDocument.defaultView.getComputedStyle(el);
    return style.display !== 'none' && style.visibility !== 'hidden';
  }

  /** 見出しの候補（短い文字だけを持つ要素） */
  function headingCandidates(doc, wants) {
    const w = wants.map((x) => x.replace(/[\s　]+/g, ''));
    const out = [];
    for (const exact of [true, false]) {
      for (const el of doc.querySelectorAll('label, legend, th, dt, h1, h2, h3, h4, h5, h6, p, span, div')) {
        if (el.children.length > 4) continue;
        if (el.tagName !== 'LABEL' && el.querySelector('input, textarea, select')) continue;
        const t = headingText(el);
        if (!t || t.length > 20) continue;
        if (exact ? w.includes(t) : w.some((x) => t.startsWith(x))) if (!out.includes(el)) out.push(el);
      }
    }
    return out;
  }

  /** 見出しより後ろで、いちばん近い部品（selector に合うもの） */
  function controlAfter(heading, selector) {
    const forId = heading.getAttribute && heading.getAttribute('for');
    if (forId) {
      const el = heading.ownerDocument.getElementById(forId);
      if (el && el.matches(selector)) return el;
    }
    let node = heading;
    for (let depth = 0; depth < 5 && node.parentElement; depth++) {
      node = node.parentElement;
      const f = Array.from(node.querySelectorAll(selector)).find(
        (x) => heading.compareDocumentPosition(x) & 4 /* Node.DOCUMENT_POSITION_FOLLOWING */
      );
      if (f) return f;
    }
    return null;
  }

  /** a と b の間（文書の順で）に、others のどれかがあるか */
  function somethingBetween(a, b, others) {
    return others.some((o) => o !== a && !o.contains(a) && !a.contains(o) && a.compareDocumentPosition(o) & 4 && o.compareDocumentPosition(b) & 4);
  }

  /**
   * 入力欄を探す。spec = { selectors: [...], headings: [...] }
   * 1. selectors（name 属性など、はっきりした目印）
   * 2. 見出しの文字のすぐ後ろの部品。ただし、間に別の項目の見出し（otherHeadings）があれば、それはその項目の欄なので使わない
   */
  function findControl(doc, spec, selector, otherHeadings) {
    for (const s of spec.selectors || []) {
      let el = null;
      try {
        el = doc.querySelector(s);
      } catch (e) {}
      if (el && el.matches(selector) && (el.type === 'file' || isUsable(el))) return el;
    }
    const own = spec.headings || [];
    const others = (otherHeadings || []).filter((x) => !own.includes(x));
    const otherEls = others.length ? headingCandidates(doc, others) : [];
    for (const h of headingCandidates(doc, own)) {
      const el = controlAfter(h, selector);
      if (!el || !(el.type === 'file' || isUsable(el))) continue;
      if (otherEls.length && somethingBetween(h, el, otherEls)) continue;
      return el;
    }
    return null;
  }

  function fire(el, type) {
    const win = el.ownerDocument.defaultView;
    el.dispatchEvent(new win.Event(type, { bubbles: true }));
  }

  /** 文字の欄に値を入れる */
  function setValue(el, value) {
    const win = el.ownerDocument.defaultView;
    const proto =
      el.tagName === 'TEXTAREA' ? win.HTMLTextAreaElement.prototype : el.tagName === 'SELECT' ? win.HTMLSelectElement.prototype : win.HTMLInputElement.prototype;
    el.focus();
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, String(value));
    fire(el, 'input');
    fire(el, 'change');
    el.dispatchEvent(new win.FocusEvent('blur', { bubbles: false }));
    fire(el, 'focusout');
  }

  /** 選択肢の中から、名前がはっきり合うものを1つだけ選ぶ（合わない・複数あるときは null） */
  function bestMatch(list, want, textOf) {
    const w = norm(want);
    if (!w) return null;
    const exact = list.filter((x) => norm(textOf(x)) === w);
    if (exact.length === 1) return exact[0];
    const loose = list.filter((x) => {
      const t = norm(textOf(x));
      return t && (t.startsWith(w) || w.startsWith(t));
    });
    return loose.length === 1 ? loose[0] : null;
  }

  /** <select> を値の名前で選ぶ。選べたら true */
  function chooseSelect(select, want) {
    const opts = Array.from(select.options).filter((o) => !o.disabled && o.value !== '');
    const o = bestMatch(opts, want, (x) => x.textContent);
    if (!o) return false;
    setValue(select, o.value);
    return true;
  }

  /** <select> に、すでに何か選ばれているか（はじめの「選択してください」は選ばれていない扱い） */
  function hasSelection(select) {
    const o = select.options[select.selectedIndex];
    return !!o && o.value !== '' && select.selectedIndex > 0;
  }

  /** ラジオボタンの組から、名前が合うものを押す */
  function chooseRadio(container, want) {
    const radios = Array.from(container.querySelectorAll('input[type=radio]')).filter((r) => !r.disabled);
    const labelOf = (r) => {
      const l = r.closest('label') || (r.id && container.ownerDocument.querySelector(`label[for="${CSS.escape(r.id)}"]`));
      return l ? l.textContent : r.value;
    };
    const r = bestMatch(radios, want, labelOf);
    if (!r) return false;
    if (!r.checked) r.click();
    return true;
  }

  function base64ToBytes(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  /** ファイルを選ぶ欄に、写真を入れる（人がファイルを選んだときと同じ合図を出す） */
  function setFiles(input, images) {
    const win = input.ownerDocument.defaultView;
    const dt = new win.DataTransfer();
    for (const img of images) dt.items.add(new win.File([base64ToBytes(img.base64)], img.name, { type: img.type || 'image/jpeg' }));
    input.files = dt.files;
    fire(input, 'input');
    fire(input, 'change');
    return dt.files.length;
  }

  /** 画面の右上に結果を出す（閉じるボタンつき） */
  function showBanner(doc, lines, isError) {
    const ID = 'frima-copy-banner';
    let el = doc.getElementById(ID);
    if (!el) {
      el = doc.createElement('div');
      el.id = ID;
      el.setAttribute('role', 'status');
      el.style.cssText =
        'position:fixed;top:12px;right:12px;z-index:2147483647;max-width:420px;max-height:70vh;overflow:auto;padding:12px 36px 12px 16px;' +
        'border-radius:8px;font:14px/1.6 system-ui,sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.2);white-space:pre-line;';
      const close = doc.createElement('button');
      close.type = 'button';
      close.textContent = '×';
      close.setAttribute('aria-label', '閉じる');
      close.style.cssText = 'position:absolute;top:6px;right:8px;border:0;background:none;font-size:18px;cursor:pointer;color:inherit;';
      close.addEventListener('click', () => el.remove());
      el.appendChild(close);
      el.appendChild(doc.createElement('div'));
      doc.body.appendChild(el);
    }
    el.style.background = isError ? '#fdecea' : '#eef7ee';
    el.style.color = isError ? '#8a1c12' : '#1d4d1f';
    el.lastChild.textContent = lines.join('\n');
  }

  const api = {
    TEXT_SELECTOR,
    norm,
    headingText,
    headingCandidates,
    controlAfter,
    findControl,
    setValue,
    bestMatch,
    chooseSelect,
    hasSelection,
    chooseRadio,
    setFiles,
    showBanner,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.FrimaForm = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
