/*
 * BUYMA の出品画面に、作った出品データを入れる（「BUYMAに反映」ボタンを押したときだけ動く）。
 *
 * 守ること
 * - ボタンを押したときに、開いている画面に1件分を入れるだけ
 * - すでに入っている欄・選ばれている項目は変えない（自分で入れた内容を消さない）
 * - 「出品する」「入力内容を確認する」「下書き保存する」などのボタンは一切押さない
 * - 名前が一致しないもの（ブランド・配送方法・カテゴリ）は、勝手に選ばずに知らせる
 *
 * BUYMA の出品画面（2026年11月にパソコンで保存した画面）の作り
 * - 1行ごとに .bmm-l-grid があり、左に見出し（.bmm-c-summary__ttl）、右に入力欄
 * - カテゴリは react-select（.Select）。1段目を選ぶと2段目・3段目が出る
 * - 配送方法は、登録済みの配送方法の表。行ごとに「名前」と「説明文」がある
 * - 商品画像は input[type=file]（最大20枚）
 */
(function (root) {
  'use strict';

  /** 文字を入れる欄。label は BUYMA の出品画面の見出し */
  const TEXT_FIELDS = [
    { key: 'title', label: '商品名', exclude: ['ブランド', 'モデル'] },
    { key: 'description', label: '商品コメント', exclude: [] },
    { key: 'price', label: '商品価格', exclude: ['参考価格', '通常出品価格'] },
    { key: 'shopName', label: '買付先ショップ名', exclude: [] },
    { key: 'memo', label: '出品メモ', exclude: [] },
    { key: 'sizeNote', label: '色・サイズ補足情報', exclude: [] },
  ];
  const MAX_IMAGES = 20;

  const FIELD_SELECTOR =
    'input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]):not([type=file]):not([type=search]), textarea';

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  async function waitFor(fn, timeoutMs, stepMs) {
    const end = Date.now() + (timeoutMs || 3000);
    for (;;) {
      const v = fn();
      if (v) return v;
      if (Date.now() > end) return null;
      await sleep(stepMs || 100);
    }
  }

  function norm(s) {
    return (s || '').normalize('NFKC').replace(/[\s　]+/g, '').toLowerCase();
  }

  /** 見出しの文字（「必須」「任意」「出品後の変更不可」などの添え書きは除く） */
  function headingText(el) {
    const clone = el.cloneNode(true);
    clone.querySelectorAll('input, textarea, select, option, button').forEach((n) => n.remove());
    return (clone.textContent || '').replace(/[\s　]+/g, '').replace(/必須|任意|\/?出品後の変更不可|[*＊※/／]/g, '');
  }

  function isUsable(el) {
    if (!el || el.disabled || el.readOnly) return false;
    const style = el.ownerDocument.defaultView.getComputedStyle(el);
    return style.display !== 'none' && style.visibility !== 'hidden';
  }

  /** BUYMA の1行（.bmm-l-grid）を見出しで探す */
  function rowByTitle(doc, title) {
    const want = title.replace(/[\s　]+/g, '');
    for (const t of doc.querySelectorAll('.bmm-c-summary__ttl')) {
      if (headingText(t) === want) return t.closest('.bmm-l-grid') || t.parentElement;
    }
    return null;
  }

  /** 見出しより後ろで、いちばん近い入力欄 */
  function fieldAfter(heading) {
    const forId = heading.getAttribute && heading.getAttribute('for');
    if (forId) {
      const el = heading.ownerDocument.getElementById(forId);
      if (el && el.matches(FIELD_SELECTOR)) return el;
    }
    let node = heading;
    for (let depth = 0; depth < 5 && node.parentElement; depth++) {
      node = node.parentElement;
      const f = Array.from(node.querySelectorAll(FIELD_SELECTOR)).find(
        (x) => heading.compareDocumentPosition(x) & Node.DOCUMENT_POSITION_FOLLOWING
      );
      if (f) return f;
    }
    return null;
  }

  function findTextField(doc, spec) {
    const want = spec.label.replace(/[\s　]+/g, '');
    const candidates = Array.from(doc.querySelectorAll('label, th, dt, legend, h1, h2, h3, h4, h5, p, span, div'));
    for (const exact of [true, false]) {
      for (const el of candidates) {
        if (el.children.length > 6) continue;
        // 入力欄を中に持つ大きな囲みは見出しではない（label で入力欄を包む作りだけは認める）
        if (el.tagName !== 'LABEL' && el.querySelector(FIELD_SELECTOR)) continue;
        const t = headingText(el);
        if (!t || t.length > 20) continue;
        if (spec.exclude.some((x) => t.includes(x))) continue;
        if (exact ? t !== want : !t.startsWith(want)) continue;
        const f = fieldAfter(el);
        if (f && isUsable(f)) return f;
      }
    }
    return null;
  }

  /** React などの画面でも反映されるよう、元の仕組みで値を入れてイベントを出す */
  function setValue(el, value) {
    const win = el.ownerDocument.defaultView;
    const proto = el.tagName === 'TEXTAREA' ? win.HTMLTextAreaElement.prototype : win.HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, String(value));
    el.dispatchEvent(new win.Event('input', { bubbles: true }));
    el.dispatchEvent(new win.Event('change', { bubbles: true }));
    el.dispatchEvent(new win.Event('blur', { bubbles: true }));
  }

  /**
   * 候補が出る入力欄に、人が打ったときと同じように文字を入れる（欄から離れない。離れると候補の一覧が閉じる作りがあるため）
   */
  function typeInto(el, value) {
    const win = el.ownerDocument.defaultView;
    focusLikeUser(el);
    const proto = el.tagName === 'TEXTAREA' ? win.HTMLTextAreaElement.prototype : win.HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, String(value));
    const last = String(value).slice(-1) || 'a';
    el.dispatchEvent(new win.KeyboardEvent('keydown', { bubbles: true, key: last }));
    el.dispatchEvent(new win.Event('input', { bubbles: true }));
    el.dispatchEvent(new win.KeyboardEvent('keyup', { bubbles: true, key: last }));
    el.dispatchEvent(new win.Event('change', { bubbles: true }));
  }

  /** キーボードの操作を知らせる（↓・Enter など。選択欄をキーボードで選ぶときに使う） */
  function key(el, name, code) {
    const win = el.ownerDocument.defaultView;
    for (const type of ['keydown', 'keyup']) {
      const ev = new win.KeyboardEvent(type, { bubbles: true, cancelable: true, key: name, code: name, keyCode: code, which: code });
      // keyCode を見る作り（古い選択欄）にも伝わるよう、確実に入れておく
      try {
        Object.defineProperty(ev, 'keyCode', { get: () => code });
        Object.defineProperty(ev, 'which', { get: () => code });
      } catch (e) {}
      el.dispatchEvent(ev);
    }
  }

  function mouse(el, type) {
    const win = el.ownerDocument.defaultView;
    el.dispatchEvent(new win.MouseEvent(type, { bubbles: true, cancelable: true, button: 0, view: win }));
  }

  /** 人がマウスで押したときと同じ順番で知らせる（候補の一覧は、作りによって反応する合図が違うため） */
  function press(el) {
    for (const type of ['mouseover', 'mousemove', 'mousedown']) mouse(el, type);
    if (!el.isConnected) return; // mousedown で選ばれて一覧が閉じた
    mouse(el, 'mouseup');
    if (el.isConnected) el.click();
  }

  /** 候補の中の、いちばん内側の部品から押す（中の部品にだけ「押したとき」の仕組みがある作りに備える。外側にも伝わる） */
  function pressDeep(el) {
    let leaf = el;
    while (leaf.firstElementChild) leaf = leaf.firstElementChild;
    press(leaf);
    return leaf !== el;
  }

  /** 入力欄を「選ばれている状態」にする（画面が別の窓の後ろにあっても、ページに伝わるように知らせる） */
  function focusLikeUser(el) {
    const win = el.ownerDocument.defaultView;
    press(el);
    el.focus();
    el.dispatchEvent(new win.FocusEvent('focus', { bubbles: false }));
    el.dispatchEvent(new win.FocusEvent('focusin', { bubbles: true }));
  }

  // ---- 文字の欄 ----
  function fillTextFields(doc, values, report) {
    for (const spec of TEXT_FIELDS) {
      const v = values[spec.key];
      if (v === null || v === undefined || String(v).trim() === '') continue;
      const field = findTextField(doc, spec);
      if (!field) {
        report.missing.push(spec.label);
        continue;
      }
      if (String(field.value || '').trim() !== '') {
        report.skipped.push(spec.label);
        continue;
      }
      setValue(field, v);
      report.filled.push(spec.label);
    }
  }

  // ---- カテゴリ（react-select を順番に選ぶ） ----
  /** 候補の中から、名前がはっきり合うものを1つだけ選ぶ（合わない・複数あるときは選ばない） */
  function bestOption(options, want) {
    const w = norm(want);
    if (!w) return null;
    const exact = options.filter((o) => norm(o.textContent) === w);
    if (exact.length === 1) return exact[0];
    const partial = options.filter((o) => {
      const t = norm(o.textContent);
      return t && (t.includes(w) || w.includes(t));
    });
    return partial.length === 1 ? partial[0] : null;
  }

  function selectedLabel(sel) {
    const v = sel.querySelector('.Select-value-label, .Select-value');
    return v ? (v.textContent || '').trim() : '';
  }

  async function selectCategory(doc, path, report) {
    const segments = String(path || '')
      .split(/\s*[>＞›»\/／]\s*/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (!segments.length) return;
    const row = rowByTitle(doc, 'カテゴリ');
    if (!row) {
      report.missing.push('カテゴリ');
      return;
    }
    const chosen = [];
    for (let i = 0; i < segments.length; i++) {
      const sel = await waitFor(() => row.querySelectorAll('.Select')[i], 2000);
      if (!sel) break; // それより下の段がない
      const already = selectedLabel(sel);
      if (already) {
        // すでに選ばれているときは変えない
        if (i === 0) {
          report.skipped.push('カテゴリ');
          return;
        }
        chosen.push(already);
        continue;
      }
      const control = sel.querySelector('.Select-control');
      if (!control) break;
      mouse(control, 'mousedown');
      const options = await waitFor(() => {
        const list = Array.from(sel.querySelectorAll('.Select-option'));
        return list.length ? list : null;
      }, 2500);
      if (!options) {
        report.notes.push(`カテゴリの${i + 1}段目の候補が出ませんでした。ご自身で選んでください。`);
        return;
      }
      const pick = bestOption(options, segments[i]);
      if (!pick) {
        mouse(control, 'mousedown'); // 開いた候補を閉じる
        report.notes.push(
          `カテゴリ「${segments.slice(0, i + 1).join(' > ')}」に合う候補が見つからなかったので、${i + 1}段目からご自身で選んでください。`
        );
        if (chosen.length) report.filled.push('カテゴリ（' + chosen.join(' > ') + ' まで）');
        return;
      }
      mouse(pick, 'mousedown');
      await waitFor(() => selectedLabel(sel), 2000);
      chosen.push((pick.textContent || '').trim());
    }
    if (chosen.length) report.filled.push('カテゴリ（' + chosen.join(' > ') + '）');
  }

  /**
   * カテゴリの i 段目（0から）を開いて、候補の名前を返す（AI に選んでもらうため）。
   * すでに選ばれていれば selected に名前が入る。段がなければ exists: false。
   */
  async function categoryLevel(doc, i, reopen) {
    const row = rowByTitle(doc, 'カテゴリ');
    if (!row) return { exists: false };
    const sel = await waitFor(() => row.querySelectorAll('.Select')[i], 2500);
    if (!sel) return { exists: false };
    const already = selectedLabel(sel);
    if (already && !reopen) return { exists: true, selected: already, options: [] };
    if (already) {
      // 選ばれていても、選び直すために候補を全部読む（読んだら閉じる）
      const scan = await scanAllOptions(sel);
      categoryClose(doc, i);
      return { exists: true, selected: already, options: scan.texts, scan: scan.info };
    }
    const scan = await scanAllOptions(sel);
    return { exists: true, selected: '', options: scan.texts, scan: scan.info };
  }

  /**
   * 候補の一覧を、下まで少しずつスクロールしながら全部集める（候補が多いと、見えている分しか画面に出さない作りがあるため）
   */
  async function scanAllOptions(sel) {
    const first = await openOptions(sel);
    if (!first) return { texts: [], info: { opened: false } };
    const texts = [];
    const seen = new Set();
    const collect = () => {
      for (const o of Array.from(sel.querySelectorAll('.Select-option'))) {
        const t = optionText(o);
        if (!seen.has(t)) {
          seen.add(t);
          texts.push(t);
        }
      }
    };
    collect();
    const menu = sel.querySelector('.Select-menu') || sel.querySelector('.Select-menu-outer');
    const info = { opened: true, rendered: texts.length, scrollHeight: menu ? menu.scrollHeight : 0, clientHeight: menu ? menu.clientHeight : 0, steps: 0 };
    if (menu && menu.scrollHeight > menu.clientHeight + 2) {
      for (let n = 0; n < 300; n++) {
        const before = menu.scrollTop;
        menu.scrollTop = before + Math.max(20, menu.clientHeight * 0.8);
        menu.dispatchEvent(new Event('scroll', { bubbles: true }));
        await new Promise((r) => setTimeout(r, 80));
        collect();
        info.steps++;
        if (menu.scrollTop === before || menu.scrollTop + menu.clientHeight >= menu.scrollHeight - 2) break;
      }
      menu.scrollTop = 0;
      menu.dispatchEvent(new Event('scroll', { bubbles: true }));
    }
    info.total = texts.length;
    return { texts, info };
  }

  /** 名前（optionText と同じ書き方）の候補を、一覧をスクロールしながら探す */
  async function findOption(sel, want) {
    const opts = await openOptions(sel);
    if (!opts) return null;
    const test = typeof want === 'function' ? want : (o) => optionText(o) === want;
    const look = () => Array.from(sel.querySelectorAll('.Select-option')).find((o) => !/is-disabled/.test(o.className || '') && test(o)) || null;
    let hit = look();
    const menu = sel.querySelector('.Select-menu') || sel.querySelector('.Select-menu-outer');
    if (!hit && menu) {
      menu.scrollTop = 0;
      for (let n = 0; n < 300 && !hit; n++) {
        const before = menu.scrollTop;
        menu.scrollTop = before + Math.max(20, menu.clientHeight * 0.8);
        menu.dispatchEvent(new Event('scroll', { bubbles: true }));
        await new Promise((r) => setTimeout(r, 80));
        hit = look();
        if (menu.scrollTop === before) break;
      }
    }
    if (hit && hit.scrollIntoView) hit.scrollIntoView({ block: 'nearest' });
    return hit;
  }

  /** 候補の名前。見出し（押せないもの）は「—」、名前と場所が分かれている候補は「名前（場所）」にする */
  function optionText(o) {
    if (/is-disabled/.test(o.className || '')) return '—（見出し：' + (o.textContent || '').trim() + '）';
    const main = o.querySelector('.bmm-c-select-option__main');
    const note = o.querySelector('.bmm-c-select-option__note');
    if (main && note) return `${main.textContent.trim()}（${note.textContent.trim()}）`;
    return (o.textContent || '').trim();
  }

  async function openOptions(sel) {
    const now = () => {
      const list = Array.from(sel.querySelectorAll('.Select-option'));
      return list.length ? list : null;
    };
    if (now()) return now();
    const control = sel.querySelector('.Select-control');
    if (!control) return null;
    // 押すたびに「開く／閉じる」が入れ替わる作りなので、開かなければもう一度押す（裏で開いた扱いのまま閉じていることがある）
    for (let n = 0; n < 3; n++) {
      press(control);
      const got = await waitFor(now, n === 0 ? 1200 : 1500);
      if (got) return got;
    }
    return null;
  }

  /** カテゴリの i 段目で、index 番目の候補を選ぶ（-1 なら閉じるだけ）。選んだ名前を返す */
  /** カテゴリの i 段目の一覧が開いていたら閉じる */
  function categoryClose(doc, i) {
    const sel = currentSel(doc, i);
    const control = sel && sel.querySelector('.Select-control');
    if (control && sel.querySelector('.Select-option')) mouse(control, 'mousedown');
  }

  async function categoryPick(doc, i, index, force) {
    const row = rowByTitle(doc, 'カテゴリ');
    const sel = row && row.querySelectorAll('.Select')[i];
    if (!sel) return '';
    if (selectedLabel(sel) && !force) return selectedLabel(sel);
    const before = selectedLabel(sel);
    // 名前で渡されたときは、一覧をスクロールしながら探して、その候補を押す
    if (typeof index === 'string') {
      const hit = index ? await findOption(sel, index) : null;
      if (!hit) {
        const control = sel.querySelector('.Select-control');
        if (control && sel.querySelector('.Select-option')) mouse(control, 'mousedown');
        if (index) lastPickInfo = `「${index}」が一覧の中に見つかりませんでした`;
        return '';
      }
      const all = Array.from(sel.querySelectorAll('.Select-option'));
      index = all.indexOf(hit);
    }
    const options = await openOptions(sel);
    if (!options) {
      lastPickInfo = `候補の一覧が開きませんでした（欄の印「${(sel.className || '').slice(0, 80)}」）`;
      return '';
    }
    if (index < 0 || index >= options.length) {
      const control = sel.querySelector('.Select-control');
      if (control) mouse(control, 'mousedown');
      return '';
    }
    if (/is-disabled/.test(options[index].className || '')) return '';
    const want = (options[index].textContent || '').trim();
    // 選び直すときは、前と違う名前になったら選べたとみなす
    const rowNow = rowByTitle(doc, 'カテゴリ');
    const label = () => {
      const l = selectedLabel(currentSel(doc, i) || sel);
      if (l && (!before || l !== before || norm(l) === norm(want))) return l;
      // 最近出品したカテゴリを選ぶと、選択欄が作り直されて別の場所に値が入ることがある。どこかに値が入れば選べたとみなす
      if (!before && rowNow) {
        const any = Array.from(rowNow.querySelectorAll('.Select')).map(selectedLabel).filter(Boolean);
        if (any.length) return any[Math.min(i, any.length - 1)];
      }
      return '';
    };
    // 候補の中の部品から押す（おすすめカテゴリの候補は、中に名前と場所の部品がある）
    pressDeep(options[index]);
    // カテゴリを選ぶと、BUYMA が次の段の候補を読み込むので、少し長めに待つ
    let got = await waitFor(label, 4000);
    if (!got && options[index].isConnected) {
      press(options[index]);
      got = await waitFor(label, 2000);
    }
    if (!got) {
      // まだ選ばれていなければ、開き直して同じ名前の候補をもう一度押す
      const again = await openOptions(currentSel(doc, i) || sel);
      const same = again && again.find((o) => (o.textContent || '').trim() === want);
      if (same) {
        pressDeep(same);
        got = await waitFor(label, 2500);
      }
    }
    if (!got) {
      // それでもだめなら、キーボードで選ぶ（↓で開いて、目当ての候補まで↓、Enter）
      const s2 = currentSel(doc, i) || sel;
      const focusEl = s2.querySelector('.Select-input') || s2.querySelector('.Select-control');
      if (focusEl) {
        if (focusEl.focus) focusEl.focus();
        if (!s2.querySelector('.Select-option')) key(focusEl, 'ArrowDown', 40);
        const opts = await waitFor(() => {
          const l = Array.from(s2.querySelectorAll('.Select-option'));
          return l.length ? l : null;
        }, 1500);
        const at = opts ? opts.findIndex((o) => (o.textContent || '').trim() === want) : -1;
        if (at >= 0) {
          const focused = () => opts.findIndex((o) => /is-focused/.test(o.className));
          for (let n = 0; n < opts.length * 2 && focused() !== at; n++) key(focusEl, focused() < at ? 'ArrowDown' : 'ArrowUp', focused() < at ? 40 : 38);
          key(focusEl, 'Enter', 13);
          got = await waitFor(label, 2500);
        }
      }
    }
    if (!got) {
      // 原因を調べるための情報（お知らせに出す）
      const s3 = currentSel(doc, i) || sel;
      lastPickInfo = `候補${options.length}件・選ぼうとした「${want}」・欄の中身「${(s3.textContent || '').trim().slice(0, 30)}」・欄の印「${(s3.className || '').slice(0, 80)}」`;
    }
    return got || '';
  }

  /** カテゴリの i 段目の選択欄（選ぶと作り直される画面があるので、毎回探し直す） */
  function currentSel(doc, i) {
    const row = rowByTitle(doc, 'カテゴリ');
    return row ? row.querySelectorAll('.Select')[i] : null;
  }
  let lastPickInfo = '';
  function categoryPickInfo() {
    return lastPickInfo;
  }

  // ---- ブランド（候補が出たら、名前が完全に同じものだけ選ぶ） ----
  async function fillBrand(doc, brand, report, noBrandIfUnknown) {
    const row = rowByTitle(doc, 'ブランド');
    if (!row) {
      if (brand) report.missing.push('ブランド');
      return;
    }
    if (!brand) {
      if (!noBrandIfUnknown) {
        report.notes.push('ブランドは仕入れ先で確認できなかったので入れていません。ブランドがない商品なら「ブランド指定なし」を選んでください。');
        return;
      }
      // 設定で「わからないときはブランド指定なし」にしているとき
      const box = Array.from(row.querySelectorAll('label')).find((l) => /ブランド指定なし/.test(l.textContent || ''));
      const cb = box && box.querySelector('input[type=checkbox]');
      if (!cb) {
        report.notes.push('「ブランド指定なし」が見つかりませんでした。ご自身で選んでください。');
        return;
      }
      if (cb.checked) {
        report.skipped.push('ブランド');
        return;
      }
      box.click();
      if (await waitFor(() => cb.checked, 800)) report.filled.push('ブランド（指定なし）');
      else report.notes.push('「ブランド指定なし」にチェックを付けられませんでした。ご自身で選んでください。');
      return;
    }
    const input = row.querySelector('input[type=text]');
    if (!input) {
      report.missing.push('ブランド');
      return;
    }
    if (String(input.value || '').trim()) {
      report.skipped.push('ブランド');
      return;
    }
    typeInto(input, brand);
    const w = norm(brand);
    // 「MAMC」と「MAMC(エムエーエムシー)」のような、読み方付きの候補も同じとみなす
    const same = (el) => {
      const t = norm(el.textContent);
      if (t === w) return true;
      // 「名前(読み方)」でぴったり終わるものだけ（候補を全部まとめた外側の箱は除く）
      if (!t.startsWith(w + '(') && !t.startsWith(w + '（')) return false;
      const rest = t.slice(w.length + 1);
      const close = rest.search(/[)）]/);
      return close >= 0 && close === rest.length - 1;
    };
    const find = () => {
      // 候補の一覧は、ブランドの欄の中に出るとは限らない（ページの最後に出す作りもある）ので、ページ全体から探す
      const scopes = [row, doc.body];
      for (const scope of scopes) {
        const hit = Array.from(scope.querySelectorAll('li, [role=option], a, div, span, p'))
          .filter((el) => el !== input && el.childElementCount <= 2 && !el.closest('#rakushuppin-banner') && el.getClientRects().length)
          .find(same);
        if (hit) return hit.closest('li, [role=option], a') || hit;
      }
      return null;
    };
    let match = await waitFor(find, 4000);
    if (!match) {
      // 一覧が出なければ、前の入れ方（入れて離れる）でもう一度
      setValue(input, '');
      setValue(input, brand);
      input.dispatchEvent(new input.ownerDocument.defaultView.KeyboardEvent('keyup', { bubbles: true, key: 'a' }));
      focusLikeUser(input);
      match = await waitFor(find, 4000);
    }
    // 見つからなかったときの手がかり：ブランド名を含む文字が、ページのどこに出ているか
    const hint = () =>
      Array.from(doc.body.querySelectorAll('*'))
        .filter((el) => el.childElementCount === 0 && norm(el.textContent).includes(w) && el !== input && !el.closest('#rakushuppin-banner'))
        .slice(0, 3)
        .map((el) => `${el.tagName.toLowerCase()}.${String(el.className || '').split(' ')[0]}「${(el.textContent || '').trim().slice(0, 20)}」${el.getClientRects().length ? '' : '（見えていない）'}`)
        .join('、');
    if (match) {
      pressDeep(match);
      // 選ばれると、欄の中身が候補の名前になるか、一覧が閉じる
      await waitFor(() => !match.isConnected || norm(input.value) !== w || !match.getClientRects().length, 1500);
      report.filled.push('ブランド');
    } else {
      const h = hint();
      report.notes.push(`ブランド「${brand}」を入れました。出てきた候補の中から選んでください（同じ名前の候補が見つからなかったので、選んでいません）。` + (h ? `（くわしく：${h}）` : '（くわしく：候補の一覧が出ていません）'));
    }
  }

  // ---- 配送方法（登録済みの表から、名前が一致する行だけチェックする） ----
  function shippingRows(doc) {
    const row = rowByTitle(doc, '配送方法');
    if (!row) return [];
    return Array.from(row.querySelectorAll('tbody tr'))
      .filter((tr) => tr.querySelector('input[type=checkbox]') && !/disabled/.test(tr.className))
      .map((tr) => {
        const ps = tr.querySelectorAll('td p');
        const name = ps[0] ? ps[0].textContent.trim() : '';
        const descEl = tr.querySelector('.bmm-c-form-table__desc');
        const desc = descEl ? descEl.textContent.trim() : '';
        return { tr, name, desc, input: tr.querySelector('input[type=checkbox]') };
      })
      .filter((r) => r.name);
  }

  /** 設定に取り込むときの名前：「配送方法の名前｜説明文」（説明文がなければ名前だけ） */
  function shippingKey(r) {
    return r.desc ? `${r.name}｜${r.desc}` : r.name;
  }

  function matchShipping(rows, saved) {
    const s = String(saved || '').trim();
    if (!s) return [];
    // 1. 一言一句同じ  2. 空白の違いだけ  3. 説明文だけで一致  4. 名前だけで一致
    const tests = [
      (r) => shippingKey(r) === s,
      (r) => norm(shippingKey(r)) === norm(s) || norm(r.name + r.desc) === norm(s),
      (r) => r.desc && norm(r.desc) === norm(s),
      (r) => norm(r.name) === norm(s),
    ];
    for (const t of tests) {
      const hit = rows.filter(t);
      if (hit.length) return hit;
    }
    return [];
  }

  async function selectShipping(doc, saved, report) {
    if (!saved) {
      report.notes.push('配送方法が選ばれていないので、入れていません。');
      return;
    }
    const rows = shippingRows(doc);
    if (!rows.length) {
      report.missing.push('配送方法');
      return;
    }
    const hit = matchShipping(rows, saved);
    if (hit.length !== 1) {
      report.notes.push(
        hit.length
          ? `配送方法「${saved}」に当てはまるものが${hit.length}つあるので、選んでいません。ご自身で選ぶか、拡張機能の設定で「この画面の配送方法を取り込む」を使ってください。`
          : `配送方法「${saved}」が、BUYMA の登録済みの配送方法に見つかりませんでした。名前を確かめてください（別の配送方法は選んでいません）。`
      );
      return;
    }
    const r = hit[0];
    if (r.input.checked) {
      report.skipped.push('配送方法');
      return;
    }
    // BUYMA は行を押すとチェックが付く作り。付かなければチェックの部分を押す
    r.tr.click();
    if (!(await waitFor(() => r.input.checked, 800))) {
      const label = r.input.closest('label') || r.input;
      label.click();
      await waitFor(() => r.input.checked, 800);
    }
    if (r.input.checked) report.filled.push('配送方法');
    else report.notes.push(`配送方法「${saved}」にチェックを付けられませんでした。ご自身で選んでください。`);
  }

  /** 配送方法をいくつでも選ぶ（設定で選んだものを全部） */
  async function selectShippingAll(doc, list, report) {
    const names = (list || []).filter(Boolean);
    if (names.length <= 1) return selectShipping(doc, names[0] || '', report);
    const sub = { filled: [], skipped: [], missing: [], notes: [] };
    let ok = 0;
    for (const name of names) {
      const before = sub.filled.length + sub.skipped.length;
      await selectShipping(doc, name, sub);
      if (sub.filled.length + sub.skipped.length > before) ok++;
    }
    if (sub.missing.length) report.missing.push('配送方法');
    if (ok) report.filled.push(`配送方法（${ok}件）`);
    report.notes.push(...sub.notes);
  }

  function readShippingOptions(doc) {
    return shippingRows(doc).map(shippingKey);
  }

  // ---- 商品画像（正方形・透かし入りの画像を、ファイルを選ぶ欄に入れる） ----
  function base64ToBytes(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  async function uploadImages(doc, images, report) {
    if (!images || !images.length) return;
    const row = rowByTitle(doc, '商品画像');
    const input = row && row.querySelector('input[type=file]');
    if (!input) {
      report.missing.push('商品画像');
      return;
    }
    const existing = row.querySelectorAll('.bmm-c-img-upload__box:not(.bmm-c-img-upload__box--empty), .bmm-c-img-upload img');
    if (existing.length) {
      report.skipped.push('商品画像');
      return;
    }
    const win = doc.defaultView;
    const dt = new win.DataTransfer();
    for (const img of images.slice(0, MAX_IMAGES)) {
      dt.items.add(new win.File([base64ToBytes(img.base64)], img.name, { type: img.type || 'image/jpeg' }));
    }
    input.files = dt.files;
    input.dispatchEvent(new win.Event('input', { bubbles: true }));
    input.dispatchEvent(new win.Event('change', { bubbles: true }));
    report.filled.push(`商品画像（${dt.files.length}枚）`);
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
    lines.push('内容を確かめてから「入力内容を確認する」を押してください。');
    return lines;
  }

  /** 文字の欄だけを入れる（すぐ終わる） */
  function fillBuyma(doc, values) {
    const report = { filled: [], skipped: [], missing: [], notes: [] };
    fillTextFields(doc, values, report);
    showBanner(doc, bannerLines(report), !report.filled.length);
    return report;
  }

  /**
   * 「買付先メモ」の1行目に、買付先名・URL・説明（仕入れ値）を入れる。
   * それぞれ、すでに入っている欄は変えない。「買付先メモを追加」は押さない。
   */
  function fillSourceMemo(doc, values, report) {
    if (!values.sourceUrl) return;
    const row = rowByTitle(doc, '買付先メモ');
    if (!row) {
      report.missing.push('買付先メモ（URL）');
      return;
    }
    const field = (unit) => {
      for (const u of Array.from(row.querySelectorAll('.bmm-c-custom-text__unit'))) {
        if (norm(u.textContent) !== norm(unit)) continue;
        const box = u.closest('.bmm-c-custom-text') || u.parentElement;
        const input = box && box.querySelector('input, textarea');
        if (input) return input;
      }
      return null;
    };
    const url = field('URL');
    if (!url) {
      report.missing.push('買付先メモ（URL）');
      return;
    }
    if (url.value.trim()) {
      report.skipped.push('買付先メモ（URL）');
      return;
    }
    setValue(url, values.sourceUrl);
    const name = field('買付先名');
    if (name && !name.value.trim() && values.sourceName) setValue(name, values.sourceName.slice(0, 100));
    const note = field('説明');
    if (note && !note.value.trim() && values.sourceNote) setValue(note, values.sourceNote.slice(0, 200));
    report.filled.push('買付先メモ（URL）');
  }

  // ---- 色・サイズ ----
  /** 色の名前から、BUYMA の「色の系統」を決める。名前の最後のほうにある色の言葉を優先（例：ミルクホワイト→ホワイト） */
  const COLOR_RULES = [
    ['マルチカラー', /マルチ|ミックス|柄|チェック|ストライプ|ボーダー|花|ドット|レオパード|迷彩|カモフラ|ペイズリー/],
    ['ホワイト', /ホワイト|白|アイボリー|クリーム|ミルク|生成|エクリュ|オフ白/],
    ['ブラック', /ブラック|黒/],
    ['グレー', /グレー|灰|チャコール|グレイ/],
    ['ブラウン', /ブラウン|茶|キャメル|モカ|チョコ|コーヒー|テラコッタ/],
    ['ベージュ', /ベージュ|オートミール|サンド|トープ|ヌード|杏|アプリコット/],
    ['グリーン', /グリーン|緑|カーキ|オリーブ|ミント|モスグリーン/],
    ['ネイビー', /ネイビー|紺/],
    ['ブルー', /ブルー|青|水色|サックス|ターコイズ|デニム|インディゴ/],
    ['パープル', /パープル|紫|ラベンダー|ライラック/],
    ['イエロー', /イエロー|黄|マスタード|レモン/],
    ['ピンク', /ピンク|ローズ|桃/],
    ['レッド', /レッド|赤|ワイン|ボルドー|バーガンディ|えんじ/],
    ['オレンジ', /オレンジ|橙/],
    ['シルバー', /シルバー|銀/],
    ['ゴールド', /ゴールド|金/],
    ['クリア', /クリア|透明/],
  ];
  function colorFamily(name) {
    const t = String(name || '').normalize('NFKC');
    if (COLOR_RULES[0][1].test(t)) return 'マルチカラー';
    let best = '';
    let pos = -1;
    for (const [key, re] of COLOR_RULES.slice(1)) {
      const g = new RegExp(re.source, 'g');
      let m;
      while ((m = g.exec(t))) {
        if (m.index >= pos) {
          pos = m.index;
          best = key;
        }
      }
    }
    return best;
  }

  /** 色・サイズ欄の、指定の名前のタブを開いて、そのタブの中身を返す */
  async function openVariationTab(doc, name) {
    const row = rowByTitle(doc, '色・サイズ');
    if (!row) return null;
    const tab = Array.from(row.querySelectorAll('[role="tab"]')).find((t) => norm(t.textContent) === norm(name));
    if (tab && !/is-active|selected/.test(tab.className) && tab.getAttribute('aria-selected') !== 'true') {
      press(tab);
      await waitFor(() => /is-active|selected/.test(tab.className) || tab.getAttribute('aria-selected') === 'true', 1500);
    }
    return row.querySelector('[role="tabpanel"].react-tabs__tab-panel--selected') || (tab ? null : row);
  }

  function rowEmpty(tr) {
    const sel = tr.querySelector('.Select');
    const label = sel ? selectedLabel(sel) : '';
    const input = tr.querySelector('input[type=text]');
    // 名前の欄がある行（色）は、名前が空なら空き行（BUYMA は「追加」した行に最初から系統を入れておくため）
    if (input) return !String(input.value || '').trim();
    return !label || /指定なし|選択してください/.test(label);
  }

  let lastRowInfo = '';
  /** 空いている行を探す。なければ「追加」を押して行を増やす */
  async function nextEmptyRow(panel, index) {
    const rows = () => Array.from(panel.querySelectorAll('tbody tr')).filter((tr) => tr.querySelector('.Select'));
    // index があれば、その番目の行（入れ終わった行を、空に見えても使い直さないため）
    let tr = index != null ? rows()[index] : rows().find(rowEmpty);
    if (tr) return tr;
    const before = rows().length;
    const add = Array.from(panel.querySelectorAll('a, button, [role=button], span, p')).find(
      (el) => /追加/.test(el.textContent || '') && el.childElementCount <= 2 && el.getClientRects().length
    );
    if (!add) {
      lastRowInfo = '「追加」が見つかりませんでした';
      return null;
    }
    pressDeep(add);
    if (!(await waitFor(() => rows().length > before, 3000))) {
      press(add);
      await waitFor(() => rows().length > before, 3000);
    }
    const added = (index != null ? rows()[index] : rows().find(rowEmpty)) || null;
    if (!added) lastRowInfo = `「${(add.textContent || '').trim()}」を押したあとの行：${rows().length}行（押す前 ${before}行）`;
    return added;
  }

  /** 1行に「選択欄（系統・サイズ）」と「名前の欄」を入れる */
  async function fillVariationRow(tr, optionWanted, text) {
    const sel = tr.querySelector('.Select');
    if (!sel) return false;
    const already = selectedLabel(sel);
    const fake = already ? [{ textContent: already }] : [];
    if (already && optionWanted(fake)) {
      // すでに目当ての系統が入っている（追加した行の最初の値など）→ 名前だけ入れる
      if (text) await setNameKept(tr, text);
      return true;
    }
    const options = await openOptions(sel);
    if (!options) return false;
    const pick = optionWanted(options);
    if (!pick) {
      const control = sel.querySelector('.Select-control');
      if (control) mouse(control, 'mousedown'); // 閉じる
      return false;
    }
    press(pick);
    await waitFor(() => selectedLabel(sel) && !/指定なし|選択してください/.test(selectedLabel(sel)), 2500);
    if (text) await setNameKept(tr, text);
    return true;
  }

  /** 人が打ったときと同じ流れで名前を入れる（欄を選ぶ → 文字を入れる → 欄から離れる）。BUYMA が覚えるのは離れたとき */
  function typeName(el, text) {
    const win = el.ownerDocument.defaultView;
    try {
      el.focus();
    } catch (e) {}
    el.dispatchEvent(new win.FocusEvent('focusin', { bubbles: true }));
    const proto = win.HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, '');
    el.dispatchEvent(new win.Event('input', { bubbles: true }));
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, String(text));
    el.dispatchEvent(new win.InputEvent('input', { bubbles: true, inputType: 'insertText', data: String(text) }));
    el.dispatchEvent(new win.Event('change', { bubbles: true }));
    el.dispatchEvent(new win.KeyboardEvent('keyup', { bubbles: true, key: String(text).slice(-1) }));
    try {
      el.blur();
    } catch (e) {}
    el.dispatchEvent(new win.FocusEvent('focusout', { bubbles: true }));
    el.dispatchEvent(new win.Event('blur', { bubbles: true }));
  }

  /** 行の名前の欄に入れ、消されていないか少し待って確かめる（系統を選んだあとに、BUYMA が名前を空に戻すことがあるため） */
  async function setNameKept(tr, text) {
    const input = () => tr.querySelector('input[type=text]');
    for (let n = 0; n < 3; n++) {
      const el = input();
      if (!el) return;
      await waitFor(() => !el.disabled, 1500);
      if (el.disabled) return;
      if (String(el.value || '').trim() !== text) typeName(el, text);
      await new Promise((r) => setTimeout(r, 500));
      const now = input();
      if (now && String(now.value || '').trim() === text) return;
    }
  }

  /** 色：「色の系統」を選び、色名を入れる。足りない行は「追加」で増やす */
  async function fillColors(doc, colors, report) {
    const list = (colors || []).map((c) => String(c).trim()).filter(Boolean).slice(0, 30);
    if (!list.length) return;
    const panel = await openVariationTab(doc, '色');
    if (!panel) return report.missing.push('色');
    // すでに入っている色はそのまま。足りない色だけ、その下の行に足す（前の入力で1色だけ入った画面でも、残りが入るように）
    const filled = Array.from(panel.querySelectorAll('tbody tr')).filter((tr) => tr.querySelector('.Select') && !rowEmpty(tr));
    const have = filled.map((tr) => norm((tr.querySelector('input[type=text]') || {}).value || ''));
    const todo = list.filter((c) => !have.includes(norm(c)));
    if (!todo.length) return report.skipped.push('色');
    if (filled.length) report.notes.push(`色はすでに${filled.length}色入っていたので、足りない色（${todo.join('・')}）だけ足しました。`);
    const start = filled.length;
    let done = 0;
    const unsure = [];
    for (const name of todo) {
      const fam = colorFamily(name) || 'マルチカラー';
      if (!colorFamily(name)) unsure.push(name);
      // カテゴリを選んだあとなどに、BUYMA が色の表を描き直すことがあるので、毎回いまの表を探し直す
      const cur = (panel.isConnected ? panel : await openVariationTab(doc, '色')) || panel;
      // done 番目の行に入れる（前の行の色名が消えて空に見えても、上書きしない）
      let tr = await nextEmptyRow(cur, start + done);
      if (!tr) {
        await new Promise((r) => setTimeout(r, 800));
        const again = await openVariationTab(doc, '色');
        if (again) tr = await nextEmptyRow(again, start + done);
      }
      if (!tr) break;
      const ok = await fillVariationRow(tr, (opts) => opts.find((o) => norm(o.textContent).startsWith(norm(fam))), name);
      if (!ok) break;
      done++;
    }
    // 最後に、入れた行の色名が全部残っているか確かめる（あとの行を足したときに、前の行の色名が空に戻ることがある）
    for (let round = 0; round < 3 && done; round++) {
      await new Promise((r) => setTimeout(r, 600));
      const p = (await openVariationTab(doc, '色')) || panel;
      const rows = Array.from(p.querySelectorAll('tbody tr')).filter((tr) => tr.querySelector('.Select'));
      let lost = 0;
      for (let k = 0; k < done; k++) {
        const tr = rows[start + k];
        const el = tr && tr.querySelector('input[type=text]');
        if (el && String(el.value || '').trim() !== todo[k]) {
          lost++;
          typeName(el, todo[k]);
        }
      }
      if (!lost) break;
    }
    if (done) report.filled.push(`色（${done}色）`);
    if (done < todo.length) report.notes.push(`色は${todo.length}色のうち${done}色を入れました。残り（${todo.slice(done).join('・')}）はご自身で入れてください。` + (lastRowInfo ? `（くわしく：${lastRowInfo}）` : ''));
    if (unsure.length) report.notes.push(`色の系統がわからなかった色（${unsure.join('・')}）は「マルチカラー」にしました。確認してください。`);
  }

  /** サイズ：サイズの選択欄から同じ名前を選ぶ（カテゴリを選んだあとに出る）。足りない行は「追加」で増やす */
  async function fillSizes(doc, sizes, report) {
    const list = (sizes || []).map((c) => String(c).trim()).filter(Boolean).slice(0, 30);
    if (!list.length) return;
    const panel = await openVariationTab(doc, 'サイズ');
    if (!panel || !panel.querySelector('.Select')) {
      report.notes.push('サイズの欄が出ていません（カテゴリを選ぶと出ます）。サイズはご自身で選んでください。');
      return;
    }
    // まず「バリエーションなし／あり」を選ぶ作り：フリーサイズだけなら「なし」、ほかは「あり」にしてから、サイズを選ぶ
    const modeSel = Array.from(panel.querySelectorAll('.Select')).find((s) => !s.closest('tbody'));
    if (modeSel) {
      const cur = selectedLabel(modeSel);
      const free = list.length === 1 && /free|フリー|均码|one/i.test(list[0]);
      const wantMode = free ? 'バリエーションなし' : 'バリエーションあり';
      if (!/バリエーション/.test(cur)) {
        const opts = await openOptions(modeSel);
        const pick = opts && opts.find((o) => norm(o.textContent) === norm(wantMode));
        if (pick) {
          pressDeep(pick);
          await waitFor(() => /バリエーション/.test(selectedLabel(modeSel)), 2500);
          await new Promise((r) => setTimeout(r, 800)); // サイズの表が出るのを待つ
        } else if (opts) {
          mouse(modeSel.querySelector('.Select-control'), 'mousedown');
        }
      }
      if (free) {
        if (/バリエーションなし/.test(selectedLabel(modeSel))) report.filled.push('サイズ（バリエーションなし）');
        await openVariationTab(doc, '色');
        return;
      }
    }
    const filled = Array.from(panel.querySelectorAll('tbody tr')).filter((tr) => tr.querySelector('.Select') && !rowEmpty(tr));
    if (filled.length) return report.skipped.push('サイズ');
    // 「サイズ名」を書く表（BUYMA の今の作り）：サイズ名の欄に1行ずつ入れ、参考日本サイズは空のまま
    const nameTable = Array.from(panel.querySelectorAll('th')).some((th) => /サイズ名/.test(th.textContent || ''));
    if (nameTable) {
      let done = 0;
      for (const name of list) {
        const tr = await nextEmptyRow(panel);
        const input = tr && tr.querySelector('input[type=text]');
        if (!input) break;
        setValue(input, name);
        await waitFor(() => String(input.value || '').trim() === name, 800);
        // 参考日本サイズは、かならず「指定なし」にする
        const jp = tr.querySelector('.Select');
        if (jp && selectedLabel(jp) !== '指定なし') {
          await fillVariationRow(tr, (opts) => opts.find((o) => norm(o.textContent) === norm('指定なし')), '');
        }
        done++;
      }
      if (done) report.filled.push(`サイズ（${list.slice(0, done).join('・')}）`);
      if (done < list.length) {
        report.notes.push(`サイズは${list.length}つのうち${done}つを入れました。残り（${list.slice(done).join('・')}）はご自身で入れてください。` + (lastRowInfo ? `（くわしく：${lastRowInfo}）` : ''));
      }
      await openVariationTab(doc, '色');
      return;
    }
    const pickSize = (want) => (opts) => {
      const w = norm(want).replace(/サイズ$/, '');
      return (
        opts.find((o) => norm(o.textContent) === w) ||
        opts.find((o) => norm(o.textContent).replace(/[(（].*$/, '') === w) ||
        (/free|フリー|均码|onesize/i.test(want) ? opts.find((o) => /フリー|free|one/i.test(o.textContent || '')) : null)
      );
    };
    let done = 0;
    const missed = [];
    for (const name of list) {
      const tr = await nextEmptyRow(panel);
      if (!tr) {
        missed.push(...list.slice(list.indexOf(name)));
        break;
      }
      if (await fillVariationRow(tr, pickSize(name), '')) done++;
      else missed.push(name);
    }
    if (done) report.filled.push(`サイズ（${done}）`);
    if (missed.length) {
      const selects = panel.querySelectorAll('.Select').length;
      const rowsN = panel.querySelectorAll('tbody tr').length;
      report.notes.push(
        `サイズ（${missed.join('・')}）は選べませんでした。ご自身で選んでください。` +
          `（くわしく：選択欄${selects}こ・行${rowsN}・${lastRowInfo || '同じ名前の候補なし'}）`
      );
    }
    await openVariationTab(doc, '色');
  }

  /**
   * カテゴリの欄を、太い枠で目立たせる。まだ選ばれていなければ赤い枠と「ここだけ手で選んでください」、
   * 選ばれていれば緑の枠。選ばれているカテゴリ（段ごとの名前）を返す。
   */
  function markCategory(doc) {
    const row = rowByTitle(doc, 'カテゴリ');
    if (!row) return [];
    const chosen = Array.from(row.querySelectorAll('.Select')).map(selectedLabel).filter(Boolean);
    const box = row.querySelector('.bmm-l-col-9') || row;
    let guide = doc.getElementById('rakushuppin-cat-guide');
    if (!guide) {
      guide = doc.createElement('div');
      guide.id = 'rakushuppin-cat-guide';
      box.insertBefore(guide, box.firstChild);
    }
    const ok = chosen.length > 0;
    // 同じ内容なら画面を変えない（見張りの仕組みが、自分の変更でまた動き続けないように）
    const text = ok
      ? `✓ カテゴリ：${chosen.join(' > ')}`
      : '▼ ここだけ手で選んでください（カテゴリ）。選ぶと、サイズが自動で入ります';
    if (guide.textContent === text) return chosen;
    box.style.outline = ok ? '3px solid #22a35a' : '5px solid #e11d48';
    box.style.outlineOffset = '6px';
    box.style.borderRadius = '6px';
    guide.style.cssText =
      'margin:0 0 8px;padding:6px 10px;border-radius:6px;font:bold 14px/1.5 system-ui,sans-serif;' +
      (ok ? 'background:#e6f6ec;color:#145c2e;' : 'background:#e11d48;color:#fff;');
    guide.textContent = text;
    return chosen;
  }

  /**
   * カテゴリの欄を見張り、最後の段まで選ばれたら、サイズを自動で入れる（1回だけ）。
   * 見張っている間も、カテゴリの欄の枠（赤→緑）を合わせて変える。
   */
  function watchCategoryThenSizes(doc, sizes, quantity, tagText) {
    const row = rowByTitle(doc, 'カテゴリ');
    if (!row) return;
    if (doc.__rakuCatWatch) doc.__rakuCatWatch.disconnect();
    let timer = null;
    const check = () => {
      const sels = Array.from(row.querySelectorAll('.Select'));
      // 開いている一覧がなく、出ている段がすべて選ばれたら完了とみなす
      return sels.length > 0 && !row.querySelector('.Select-option') && sels.every((s) => selectedLabel(s));
    };
    const run = async () => {
      if (!check()) return;
      obs.disconnect();
      doc.__rakuCatWatch = null;
      showBanner(doc, ['ラク出品：カテゴリが選ばれたので、サイズを入れています…'], false);
      await new Promise((r) => setTimeout(r, 1200)); // サイズの欄が出るのを待つ
      const report = { filled: [], skipped: [], missing: [], notes: [] };
      try {
        await fillSizes(doc, sizes, report);
      } catch (e) {
        report.notes.push('サイズを入れられませんでした。ご自身で選んでください。');
      }
      try {
        fillQuantity(doc, quantity, report);
      } catch (e) {}
      try {
        await fillTags(doc, tagText, report); // タグはカテゴリを選ぶと出てくる
      } catch (e) {}
      showBanner(doc, ['✓ ラク出品：カテゴリが選ばれたので、サイズ・タグを入れました', ...bannerLines(report).filter((l) => !/^内容を確かめて/.test(l)), '内容を確かめてから「入力内容を確認する」を押してください。'], !report.filled.length);
    };
    const obs = new MutationObserver((list) => {
      if (list.every((m) => m.target.id === 'rakushuppin-cat-guide' || (m.target.closest && m.target.closest('#rakushuppin-cat-guide')))) return;
      markCategory(doc);
      clearTimeout(timer);
      // 次の段が出てくる途中で決めつけないよう、少し落ち着いてから確かめる
      timer = setTimeout(run, 1500);
    });
    obs.observe(row, { subtree: true, childList: true, characterData: true });
    doc.__rakuCatWatch = obs;
  }

  /**
   * 買付数量（在庫数など）を入れる。見出しや欄の名前に「数量」「買付可能」「在庫」が付いた、数字を入れる欄を探す。
   * 入っている欄はそのまま。見つからなければ、見つからなかったことだけ知らせる。
   */
  function fillQuantity(doc, qty, report) {
    if (!qty) return;
    const want = /数量|買付可能|買い付け可能|在庫数|在庫/;
    const inputs = new Set();
    // 1) 見出し（左の題名）が数量の行の中の入力欄
    for (const ttl of Array.from(doc.querySelectorAll('.bmm-c-summary__ttl'))) {
      if (!want.test(ttl.textContent || '')) continue;
      const row = ttl.closest('.bmm-l-grid');
      if (row) row.querySelectorAll('input[type=text], input[type=number], input:not([type])').forEach((i) => inputs.add(i));
    }
    // 2) 表の見出し（th）が数量の列の入力欄
    for (const th of Array.from(doc.querySelectorAll('th'))) {
      if (!want.test(th.textContent || '')) continue;
      const table = th.closest('.bmm-c-form-table') || th.closest('table');
      const idx = Array.from(th.parentElement.children).indexOf(th);
      if (!table || idx < 0) continue;
      for (const tr of Array.from(table.querySelectorAll('tbody tr'))) {
        const td = tr.children[idx];
        const input = td && td.querySelector('input');
        if (input) inputs.add(input);
      }
    }
    // 3) 欄の名前・説明が数量の入力欄
    for (const input of Array.from(doc.querySelectorAll('input'))) {
      const label = [input.getAttribute('placeholder'), input.getAttribute('aria-label'), input.getAttribute('name')].join(' ');
      const unit = input.closest('.bmm-c-custom-text');
      if (want.test(label) || (unit && want.test(unit.textContent || ''))) inputs.add(input);
    }
    let n = 0;
    for (const input of inputs) {
      if (input.disabled || input.type === 'checkbox' || input.type === 'radio') continue;
      if (String(input.value || '').trim()) continue;
      setValue(input, String(qty));
      n++;
    }
    if (n) report.filled.push(`買付数量（${qty}・${n}か所）`);
    else if (!inputs.size) report.notes.push(`買付数量の欄が見つかりませんでした（${qty}を入れる予定でした）。ご自身で入れてください。`);
  }


  // ---- シーズン（登録する時期で決める） ----
  /** 登録する日のシーズン：9〜2月は秋冬（例：2026年12月 → 2026-27 秋冬）、3〜8月は春夏（例：2027年4月 → 2027 春夏） */
  function seasonFor(date) {
    const d = date || new Date();
    const m = d.getMonth() + 1;
    const y = d.getFullYear();
    if (m >= 9) return { kind: 'AW', y };
    if (m <= 2) return { kind: 'AW', y: y - 1 };
    return { kind: 'SS', y };
  }
  /** BUYMA のシーズンの選択肢の文字が、そのシーズンか（「2026-27AW」「2026-2027秋冬」「2027SS」「2027春夏」などに合わせる） */
  function seasonMatches(text, s) {
    const t = String(text || '').normalize('NFKC').replace(/\s+/g, '').toLowerCase();
    if (!t.includes(String(s.y))) return false;
    if (s.kind === 'AW') {
      const next = String(s.y + 1);
      return /aw|fw|秋冬|fall|winter/.test(t) && (t.includes(next) || t.includes(String(s.y) + '-' + next.slice(2)) || t.includes(String(s.y) + '/' + next.slice(2)));
    }
    return /ss|春夏|spring|summer/.test(t) && !/aw|fw|秋冬/.test(t);
  }
  function seasonLabel(s) {
    return s.kind === 'AW' ? `${s.y}-${String(s.y + 1).slice(2)} 秋冬` : `${s.y} 春夏`;
  }
  /** シーズンは、いつも「設定なし」を選ぶ（BUYMA の選択肢の書き方が「指定なし」などでも合わせる） */
  const SEASON_NONE = /設定なし|指定なし|選択しない|^なし$/;
  async function fillSeason(doc, report) {
    const row = rowByTitle(doc, 'シーズン');
    if (!row) return;
    const native = row.querySelector('select');
    if (native) {
      const opt = Array.from(native.options).find((o) => SEASON_NONE.test(o.textContent.trim()));
      if (!opt) return report.notes.push('シーズンの「設定なし」が選択肢に見つかりませんでした。ご自身で選んでください。');
      if (native.value === opt.value) return report.skipped.push('シーズン');
      native.value = opt.value;
      native.dispatchEvent(new Event('change', { bubbles: true }));
      return report.filled.push(`シーズン（${opt.textContent.trim()}）`);
    }
    const sel = row.querySelector('.Select');
    if (!sel) return;
    if (SEASON_NONE.test(selectedLabel(sel))) return report.skipped.push('シーズン');
    const hit = await findOption(sel, (o) => SEASON_NONE.test((o.textContent || '').trim()));
    if (!hit) {
      const control = sel.querySelector('.Select-control');
      if (control && sel.querySelector('.Select-option')) mouse(control, 'mousedown');
      // 「設定なし」が一覧にないときは、何も選んでいない状態（選択してください）ならそのままでよい
      if (!selectedLabel(sel) || /選択してください/.test(selectedLabel(sel))) return report.skipped.push('シーズン');
      return report.notes.push('シーズンの「設定なし」が選択肢に見つかりませんでした。ご自身で選んでください。');
    }
    const label = (hit.textContent || '').trim();
    pressDeep(hit);
    await waitFor(() => SEASON_NONE.test(selectedLabel(sel)), 2000);
    if (SEASON_NONE.test(selectedLabel(sel))) report.filled.push(`シーズン（${selectedLabel(sel)}）`);
    else report.notes.push(`シーズン「${label}」を選べませんでした。ご自身で選んでください。`);
  }

  // ---- 購入期限（販売期間）：選べるいちばん先の日にする ----
  function rowStarting(doc, prefix) {
    for (const t of doc.querySelectorAll('.bmm-c-summary__ttl')) {
      if (headingText(t).startsWith(prefix)) return t.closest('.bmm-l-grid') || t.parentElement;
    }
    return null;
  }
  /** 日付を BUYMA の書き方（2026/12/16）にする */
  function ymd(d) {
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())}`;
  }
  /** 開いているカレンダー（「日月火水木金土」と日付が並ぶ、いちばん小さいかたまり） */
  function findCalendar(doc) {
    const cands = Array.from(doc.querySelectorAll('div, table, section')).filter((el) => {
      if (el.textContent.length > 3000 || !el.getClientRects().length) return false;
      const t = norm(el.textContent);
      return t.includes('日月火水木金土') && /\d{4}年?\d{1,2}月/.test(t) && dayCells(el).length >= 28;
    });
    return cands.sort((a, b) => a.textContent.length - b.textContent.length)[0] || null;
  }
  function dayCells(cal) {
    return Array.from(cal.querySelectorAll('td, button, a, span, div, li')).filter((el) => el.childElementCount === 0 && /^\d{1,2}$/.test((el.textContent || '').trim()));
  }
  function calendarMonth(cal) {
    const m = norm(cal.textContent).match(/(\d{4})年?(\d{1,2})月/);
    return m ? m[1] + '-' + m[2] : '';
  }
  /** 選べない日か（グレー・押せない印） */
  function dayDisabled(el) {
    for (let e = el, n = 0; e && n < 3; e = e.parentElement, n++) {
      const c = String(e.className && e.className.baseVal !== undefined ? e.className.baseVal : e.className || '');
      if (/disabled|unselectable|is-out|outside|blocked/i.test(c) || e.getAttribute('aria-disabled') === 'true' || e.disabled) return true;
    }
    const st = el.ownerDocument.defaultView.getComputedStyle(el);
    const rgb = (st.color.match(/\d+/g) || []).map(Number);
    if (rgb.length >= 3 && (rgb[0] + rgb[1] + rgb[2]) / 3 > 170) return true; // 薄い灰色の日
    if (Number(st.opacity) < 0.6 || st.pointerEvents === 'none') return true;
    return false;
  }
  /** カレンダーの中の「その月の日」だけ（前の月・次の月の日を除く。1日から月末まで） */
  function monthDays(cal) {
    const cells = dayCells(cal);
    const nums = cells.map((c) => Number(c.textContent.trim()));
    const first = nums.indexOf(1);
    if (first < 0) return [];
    let end = nums.length;
    for (let i = first + 1; i < nums.length; i++) if (nums[i] === 1) { end = i; break; }
    return cells.slice(first, end);
  }
  function nextButton(cal) {
    for (let scope = cal, n = 0; scope && n < 4; scope = scope.parentElement, n++) {
      const b = nextButtonIn(scope);
      if (b) return b;
    }
    return null;
  }
  function nextButtonIn(cal) {
    const all = Array.from(cal.querySelectorAll('button, a, span, i, div'));
    return (
      all.find((el) => /next|次/i.test(String(el.className || '') + ' ' + (el.getAttribute('aria-label') || '') + ' ' + (el.title || ''))) ||
      all.find((el) => /^[>＞›»]$/.test((el.textContent || '').trim())) ||
      null
    );
  }
  /** 購入期限：3か月後の同じ日の前日（例：12月2日 → 3月1日）。その月にその日がなければ、その月の最後の日 */
  function deadlineFor(today) {
    const d = today ? new Date(today) : new Date();
    const t = new Date(d.getFullYear(), d.getMonth() + 3, d.getDate());
    if (t.getDate() !== d.getDate()) return new Date(d.getFullYear(), d.getMonth() + 4, 0);
    t.setDate(t.getDate() - 1);
    return t;
  }
  async function fillDeadline(doc, report, today) {
    const row = rowStarting(doc, '購入期限');
    if (!row) return;
    const input = row.querySelector('input:not([type=hidden]):not([type=checkbox])');
    if (!input) return;
    // 1. 日付の欄（いちばん先の日が決まっている）
    if (input.type === 'date') {
      if (!input.max) return report.notes.push('購入期限のいちばん先の日がわからなかったので、変えていません。ご自身で選んでください。');
      if (input.value === input.max) return report.skipped.push('購入期限');
      setValue(input, input.max);
      return report.filled.push(`購入期限（${input.max}）`);
    }
    // 2. カレンダーで選ぶ欄：欄を押してカレンダーを開き、目当ての月まで送って、その日を押す
    const target = deadlineFor(today);
    const want = ymd(target);
    if (input.value === want) return report.skipped.push('購入期限');
    const before = input.value;
    press(input);
    input.focus();
    const cal = await waitFor(() => findCalendar(doc), 1500);
    if (cal) {
      const wantMonth = `${target.getFullYear()}-${target.getMonth() + 1}`;
      for (let n = 0; n < 6; n++) {
        const now = findCalendar(doc) || cal;
        const m = calendarMonth(now);
        if (m === wantMonth) break;
        const btn = nextButton(now);
        if (!btn) break;
        press(btn);
        if (!(await waitFor(() => calendarMonth(findCalendar(doc) || now) !== m, 800))) break;
      }
      const now = findCalendar(doc) || cal;
      const label = `${target.getFullYear()}年${target.getMonth() + 1}月${target.getDate()}日`;
      const days = monthDays(now);
      let day = days.find((d) => (d.getAttribute('aria-label') || '').includes(label)) || (calendarMonth(now) === wantMonth ? days.find((d) => Number(d.textContent.trim()) === target.getDate()) : null);
      if (day && dayDisabled(day)) {
        // その日が選べない：その日より前で選べるいちばん先の日
        const ok = days.filter((d) => !dayDisabled(d) && Number(d.textContent.trim()) <= target.getDate());
        day = ok[ok.length - 1] || null;
      }
      if (day) {
        press(day);
        await waitFor(() => input.value !== before, 1000);
        if (input.value && input.value !== before) return report.filled.push(`購入期限（${input.value}）`);
      }
    }
    // 3. カレンダーで選べなかったとき：日付を書き入れて、確かめるよう知らせる
    setValue(input, want);
    report.filled.push(`購入期限（${want}）`);
    report.notes.push(`購入期限を ${want} と書き入れました。BUYMA の画面で、その日になっているか確かめてください。`);
  }

  // ---- タグ（商品名・説明文などに出てくる言葉のタグだけチェックする） ----
  /** 自動では付けないタグ（買付なので「在庫あり」「スピード配送」は付けない。商品から判断できないものも付けない） */
  const TAG_NEVER = /在庫あり|在庫有|スピード配送|即日|即納|追加料金|関税込|送料込|国内発送/;
  /** 必ず付けるタグ */
  const TAG_ALWAYS = /^日本未入荷$/;
  function tagBoxes(doc) {
    const row = rowByTitle(doc, 'タグ');
    let scope = row;
    if (!scope) {
      const hint = Array.from(doc.querySelectorAll('label')).find((el) => /日本未入荷|オーバーサイズ/.test(el.textContent || ''));
      scope = hint && (hint.closest('.bmm-l-grid') || hint.parentElement);
    }
    if (!scope) return [];
    return Array.from(scope.querySelectorAll('label'))
      .map((label) => ({ label, input: label.querySelector('input[type=checkbox]') || (label.htmlFor && doc.getElementById(label.htmlFor)), name: (label.textContent || '').trim() }))
      .filter((t) => t.input && t.name && !/ブランド指定なし/.test(t.name));
  }
  /** 商品の文字に出てくるタグの名前（かっこの中は見ない） */
  function tagsFor(names, text) {
    const t = norm(text);
    return names.filter((n) => {
      if (TAG_ALWAYS.test(String(n).trim())) return true;
      if (TAG_NEVER.test(n)) return false;
      const key = norm(String(n).replace(/[（(].*?[)）]/g, ''));
      return key.length >= 2 && t.includes(key);
    });
  }
  async function fillTags(doc, text, report) {
    const boxes = tagBoxes(doc);
    if (!boxes.length) return;
    const want = tagsFor(boxes.map((b) => b.name), text || '').slice(0, 12);
    let n = 0;
    for (const b of boxes) {
      if (!want.includes(b.name) || b.input.checked) continue;
      b.label.click();
      if (!(await waitFor(() => b.input.checked, 600))) {
        b.input.click();
        await waitFor(() => b.input.checked, 600);
      }
      if (b.input.checked) n++;
    }
    if (n) report.filled.push(`タグ（${want.filter((w) => boxes.find((b) => b.name === w && b.input.checked)).join('・')}）`);
  }

  /** 全部入れる：文字の欄 → カテゴリ → ブランド → 配送方法 → 画像 */
  async function fillBuymaAll(doc, values) {
    const report = { filled: [], skipped: [], missing: [], notes: [] };
    showBanner(doc, ['ラク出品：入力しています…'], false);
    fillTextFields(doc, values, report);
    try {
      fillSourceMemo(doc, values, report);
    } catch (e) {
      report.notes.push('買付先メモに URL を入れられませんでした。ご自身で入れてください。');
    }
    // カテゴリは、拡張機能の画面が AI と相談しながら1段ずつ選ぶ（categoryByPopup）。そうでなければここで選ぶ
    if (!values.categoryByPopup) {
      try {
        await selectCategory(doc, values.category, report);
      } catch (e) {
        report.notes.push('カテゴリを選べませんでした。ご自身で選んでください。');
      }
    }
    try {
      await fillColors(doc, values.colors, report);
    } catch (e) {
      report.notes.push('色を入れられませんでした。ご自身で選んでください。');
    }
    const catChosen = markCategory(doc).length > 0;
    if (catChosen) {
      try {
        await fillSizes(doc, values.sizes, report);
      } catch (e) {
        report.notes.push('サイズを入れられませんでした。ご自身で選んでください。');
      }
    } else if ((values.sizes && values.sizes.length) || values.tagText) {
      // カテゴリがまだ：選ばれた瞬間にサイズを自動で入れるよう、カテゴリの欄を見張っておく
      watchCategoryThenSizes(doc, values.sizes, values.quantity, values.tagText);
      report.notes.push('カテゴリを赤い枠で選ぶと、サイズは自動で入ります（もう一度押さなくて大丈夫です）。');
    }
    try {
      fillQuantity(doc, values.quantity, report);
    } catch (e) {}
    try {
      await fillDeadline(doc, report, values.today);
    } catch (e) {
      report.notes.push('購入期限を変えられませんでした。ご自身で選んでください。');
    }
    try {
      await fillSeason(doc, report);
    } catch (e) {
      report.notes.push('シーズンを選べませんでした。ご自身で選んでください。');
    }
    // タグ：出ていれば入れる（カテゴリを選ぶと出てくるときは、選ばれたときにも入れる）
    try {
      await fillTags(doc, values.tagText, report);
    } catch (e) {}
    try {
      await fillBrand(doc, values.brand, report, values.noBrandIfUnknown === true);
    } catch (e) {
      report.notes.push('ブランドを入れられませんでした。ご自身で入れてください。');
    }
    try {
      await selectShippingAll(doc, values.shippingList && values.shippingList.length ? values.shippingList : [values.shipping], report);
    } catch (e) {
      report.notes.push('配送方法を選べませんでした。ご自身で選んでください。');
    }
    try {
      await uploadImages(doc, values.images, report);
    } catch (e) {
      report.notes.push('画像を入れられませんでした。画像 ZIP を使ってご自身で入れてください。');
    }
    showBanner(doc, bannerLines(report), !report.filled.length);
    return report;
  }

  /**
   * 「色・サイズ」欄の作りを調べる（自動入力を作るための下調べ。値は何も変えない）。
   * 色・サイズのタブを順に開き、選択欄の候補・ボタン・入力欄・画面の作りを集めて返す。
   * 調べるのはこの欄の中だけ（会員情報など、ほかの欄は読まない）。
   */
  async function inspectVariation(doc) {
    const row = rowByTitle(doc, '色・サイズ');
    if (!row) return { found: false };
    const t = (el) => (el ? (el.textContent || '').replace(/\s+/g, ' ').trim() : '');
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const tabs = Array.from(row.querySelectorAll('[role="tab"]'));
    const before = Math.max(0, tabs.findIndex((x) => /is-active|selected/.test(x.className)));
    const out = { found: true, tabs: [] };
    for (const tab of tabs.length ? tabs : [null]) {
      if (tab) {
        tab.click();
        await wait(500);
      }
      const panel = row.querySelector('[role="tabpanel"].react-tabs__tab-panel--selected') || row;
      const selects = [];
      for (const sel of Array.from(panel.querySelectorAll('.Select'))) {
        const control = sel.querySelector('.Select-control');
        const item = { current: t(sel.querySelector('.Select-value')), options: [] };
        if (control && !sel.classList.contains('is-disabled')) {
          mouse(control, 'mousedown');
          const opts = await waitFor(() => {
            const list = Array.from(sel.querySelectorAll('.Select-option'));
            return list.length ? list : null;
          }, 1500);
          item.options = (opts || []).slice(0, 300).map(t);
          if (opts) mouse(control, 'mousedown'); // 開いた候補を閉じる（何も選ばない）
          await wait(150);
        }
        selects.push(item);
      }
      out.tabs.push({
        name: tab ? t(tab) : '',
        selects,
        buttons: Array.from(panel.querySelectorAll('button, [role="button"], a')).map(t).filter(Boolean),
        inputs: Array.from(panel.querySelectorAll('input, textarea, select')).map((e) => ({
          tag: e.tagName.toLowerCase(),
          type: e.getAttribute('type') || '',
          placeholder: e.getAttribute('placeholder') || '',
          disabled: !!e.disabled,
          checked: !!e.checked,
          label: t(e.closest('label')),
        })),
        html: panel.outerHTML.replace(/<svg[\s\S]*?<\/svg>/g, '<svg/>').replace(/\svalue="[^"]*"/g, '').slice(0, 80000),
      });
    }
    if (tabs[before]) tabs[before].click();
    // カテゴリの欄（候補を開いた状態）と、ブランドの欄の作りも残す（自動で選べないときの原因を調べるため）
    const clean = (el) => (el ? el.outerHTML.replace(/<svg[\s\S]*?<\/svg>/g, '<svg/>').slice(0, 60000) : '');
    const cat = rowByTitle(doc, 'カテゴリ');
    if (cat) {
      const sel = cat.querySelector('.Select');
      if (sel && !selectedLabel(sel)) {
        await openOptions(sel);
        await wait(300);
      }
      out.category = clean(cat);
      if (sel && !selectedLabel(sel)) {
        const scan = await scanAllOptions(sel);
        out.categoryScan = { info: scan.info, texts: scan.texts.slice(0, 500) };
      }
      const control = sel && sel.querySelector('.Select-control');
      if (control && sel.querySelector('.Select-option')) mouse(control, 'mousedown');
    }
    out.brand = clean(rowByTitle(doc, 'ブランド'));
    out.deadline = clean(rowStarting(doc, '購入期限'));
    // 購入期限のカレンダーの作り（開いて見るだけ。日付は押さない）
    const dl = rowStarting(doc, '購入期限');
    const dlInput = dl && dl.querySelector('input:not([type=hidden])');
    if (dlInput) {
      press(dlInput);
      const cal = await waitFor(() => findCalendar(doc), 1500);
      out.deadlineCalendar = cal ? clean(cal).slice(0, 30000) : '（カレンダーが見つかりませんでした）';
    }
    // シーズン・タグの欄の作り（自動入力を作るための下調べ。何も選ばない）
    const season = rowByTitle(doc, 'シーズン');
    if (season) {
      out.season = clean(season);
      const sel = season.querySelector('.Select');
      if (sel && !selectedLabel(sel)) {
        const scan = await scanAllOptions(sel);
        out.seasonScan = { info: scan.info, texts: scan.texts.slice(0, 200) };
        const control = sel.querySelector('.Select-control');
        if (control && sel.querySelector('.Select-option')) mouse(control, 'mousedown');
      }
    }
    const tagBox = Array.from(doc.querySelectorAll('label, .bmm-c-checkbox')).find((el) => /日本未入荷|オーバーサイズ/.test(el.textContent || ''));
    const tagRow = rowByTitle(doc, 'タグ') || (tagBox && (tagBox.closest('.bmm-l-grid') || tagBox.parentElement));
    out.tags = clean(tagRow).slice(0, 60000);
    out.tagTexts = tagRow ? Array.from(tagRow.querySelectorAll('label, .bmm-c-checkbox')).map((el) => (el.textContent || '').trim()).filter(Boolean).slice(0, 300) : [];
    // 欄の題名の一覧と、数量・在庫・買付に関係しそうな欄（買付数量を入れるため）
    out.titles = Array.from(doc.querySelectorAll('.bmm-c-summary__ttl')).map((t) => (t.textContent || '').trim());
    out.quantity = Array.from(doc.querySelectorAll('.bmm-c-summary__ttl, th, .bmm-c-custom-text__unit, label'))
      .filter((el) => /数量|在庫|買付可|購入可/.test(el.textContent || ''))
      .slice(0, 5)
      .map((el) => clean(el.closest('.bmm-l-grid') || el.closest('table') || el.parentElement).slice(0, 20000));
    return out;
  }

  const api = { deadlineFor, seasonFor, seasonMatches, tagsFor, fillBuyma, fillBuymaAll, readShippingOptions, matchShipping, bestOption, categoryLevel, categoryPick, showBanner, inspectVariation, colorFamily, categoryPickInfo, markCategory, TEXT_FIELDS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.RakuBuymaFill = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
