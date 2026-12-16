/*
 * 出品データの確認・修正画面（登録・持ち主の編集・スタッフのコピー出品で共通）。
 * mode：'new'（新しく登録）／'edit'（持ち主が直す）／'copy'（スタッフがコピー出品する。変更は自分の端末だけに残る）
 */
(function (root) {
  'use strict';

  const I = root.FrimaItem;

  function h(tag, attrs, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'class') el.className = v;
      else if (v === true) el.setAttribute(k, '');
      else el.setAttribute(k, v);
    }
    for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) el.append(c instanceof Node ? c : String(c));
    return el;
  }

  /**
   * opts = {
   *   container, adapter, mode, item, images: [{ path?, url, blob? }], templates: [{ name, body }],
   *   canFill: () => boolean,
   *   onSave(item, images), onDelete(item), onFill(item, images), onDownload(images), onCopy(text, label), onChange(item, images)
   * }
   */
  function createEditor(opts) {
    const ad = opts.adapter;
    const mode = opts.mode;
    const it0 = I.normalize(opts.item);
    let images = (opts.images || []).map((x) => Object.assign({ on: true }, x));
    const inputs = {};
    const box = opts.container;
    box.textContent = '';

    const issuesEl = h('ul', { class: 'issues' });
    const imagesEl = h('div', { class: 'images' });

    function fieldInput(f) {
      const id = 'f_' + f.key;
      const v = I.displayValue(it0, f.key);
      let el;
      if (f.kind === 'textarea') el = h('textarea', { id, rows: 8 });
      else if (f.kind === 'select') {
        el = h('select', { id }, h('option', { value: '' }, '（選ばない）'), ...f.options.map((o) => h('option', { value: o }, o)));
        if (v && !f.options.includes(v)) el.append(h('option', { value: v }, v));
      } else el = h('input', { id, type: f.kind === 'number' ? 'number' : 'text', min: f.kind === 'number' ? '0' : null, inputmode: f.kind === 'number' ? 'numeric' : null });
      el.value = v;
      if (f.kind === 'category') el.placeholder = '例：レディース > トップス > ニット/セーター';
      el.addEventListener('input', changed);
      el.addEventListener('change', changed);
      inputs[f.key] = el;
      const count = f.max ? h('span', { class: 'count' }) : null;
      // 商品名・説明のコピーは、管理番号を付けた形
      const copyBtn = h('button', { class: 'mini', type: 'button', onclick: () => opts.onCopy(I.displayValue(I.forListing(read()), f.key), f.label) }, 'コピー');
      const hint = f.hint ? h('p', { class: 'small muted hint' }, f.hint) : '';
      return [h('div', { class: 'fieldhead' }, h('label', { for: id }, f.label, count ? ' ' : '', count || ''), copyBtn), el, hint];
    }

    function counts() {
      for (const f of ad.FIELDS) {
        if (!f.max) continue;
        const el = inputs[f.key];
        const c = el.parentElement && box.querySelector(`label[for="f_${f.key}"] .count`);
        if (!c) continue;
        // 商品名・説明は、管理番号を付けた形で数える
        const listed = I.forListing(read());
        const withNo = (f.key === 'title' || f.key === 'description') && !!listed.manageNo;
        const n = Array.from(withNo ? listed[f.key] : el.value).length;
        c.textContent = `${n}／${f.max}文字${withNo ? '（管理番号を含む）' : ''}`;
        c.classList.toggle('over', n > f.max);
      }
    }

    function read() {
      const x = Object.assign({}, it0);
      for (const f of ad.FIELDS) x[f.key] = inputs[f.key].value;
      return I.normalize(x);
    }

    function chosenImages() {
      return images.filter((x) => x.on);
    }

    function renderIssues() {
      issuesEl.textContent = '';
      const list = ad.check(read(), { imageCount: chosenImages().length });
      for (const i of list) issuesEl.append(h('li', { class: i.level }, i.message));
      return list;
    }

    let timer = null;
    function changed() {
      counts();
      clearTimeout(timer);
      timer = setTimeout(() => {
        renderIssues();
        if (opts.onChange) opts.onChange(read(), images);
      }, 250);
    }

    function renderImages() {
      imagesEl.textContent = '';
      images.forEach((im, i) => {
        const move = (d) => {
          const j = i + d;
          if (j < 0 || j >= images.length) return;
          [images[i], images[j]] = [images[j], images[i]];
          renderImages();
          changed();
        };
        imagesEl.append(
          h(
            'figure',
            { class: im.on ? '' : 'off' },
            h('img', { src: im.url || '', alt: `写真${i + 1}` }),
            h(
              'div',
              { class: 'ctl' },
              h('button', { type: 'button', title: '前へ', 'aria-label': `写真${i + 1}を前へ`, onclick: () => move(-1) }, '◀'),
              h(
                'button',
                {
                  type: 'button',
                  'aria-label': im.on ? `写真${i + 1}を使わない` : `写真${i + 1}を使う`,
                  onclick: () => {
                    im.on = !im.on;
                    renderImages();
                    changed();
                  },
                },
                im.on ? '使う' : '外す'
              ),
              h('button', { type: 'button', title: '後ろへ', 'aria-label': `写真${i + 1}を後ろへ`, onclick: () => move(1) }, '▶')
            )
          )
        );
      });
    }

    const fileInput = h('input', {
      type: 'file',
      accept: 'image/*',
      multiple: true,
      hidden: true,
      onchange: async (e) => {
        for (const f of Array.from(e.target.files || [])) {
          try {
            const blob = await root.FrimaImages.toJpeg(f, { maxPx: (root.FrimaConfig && root.FrimaConfig.imageMaxPx) || 1280 });
            images.push({ blob, url: URL.createObjectURL(blob), on: true });
          } catch (err) {
            opts.onError && opts.onError(`写真「${f.name}」を読めませんでした`);
          }
        }
        e.target.value = '';
        renderImages();
        changed();
      },
    });

    const tplSelect =
      opts.templates && opts.templates.length
        ? h(
            'select',
            {
              'aria-label': '定型文を説明文に足す',
              onchange: (e) => {
                const t = opts.templates[Number(e.target.value)];
                if (t) {
                  inputs.description.value = I.appendTemplate(inputs.description.value, t.body);
                  changed();
                }
                e.target.value = '';
              },
            },
            h('option', { value: '' }, '定型文を説明文に足す…'),
            ...opts.templates.map((t, i) => h('option', { value: String(i) }, t.name))
          )
        : null;

    const inHand = h('input', { type: 'checkbox', id: 'inHand' });
    const fillBtn = h('button', { type: 'button' }, '出品画面に入力');
    const fillHint = h('p', { class: 'hint' }, '「出品画面に入力」は、メルカリの「商品の出品」の画面（下に「出品する」ボタンがある画面）を開くと押せます。');
    fillBtn.addEventListener('click', () => {
      const list = renderIssues();
      if (!inHand.checked) return opts.onError('「手元にあり、自分で発送します」にチェックを入れてください。');
      const errs = list.filter((x) => x.level === 'error');
      if (errs.length) return opts.onError('直してから入力してください：\n' + errs.map((x) => '・' + x.message).join('\n'));
      opts.onFill(read(), chosenImages(), fillBtn);
    });

    const children = [];
    if (mode === 'copy')
      children.push(
        h('p', { class: 'small muted' }, 'そのまま入力できます。変えたいところは自由に直せます（直した内容はあなたの端末にだけ残り、持ち主のデータは変わりません）。')
      );
    for (const f of ad.FIELDS) {
      children.push(...fieldInput(f));
      if (f.key === 'description' && tplSelect) children.push(tplSelect);
    }
    children.push(
      h('label', null, '写真 ', h('span', { class: 'small muted' }, `（上から${ad.LIMITS.imagesMax}枚まで。「外す」にした写真は使いません）`)),
      imagesEl,
      h('button', { type: 'button', class: 'ghost', onclick: () => fileInput.click() }, mode === 'copy' ? '自分で撮った写真を足す' : '写真を足す'),
      fileInput,
      issuesEl,
      h('label', { class: 'confirm', for: 'inHand' }, inHand, h('span', null, 'この商品は手元にあり、自分で発送します')),
      fillBtn,
      fillHint,
      h('p', { class: 'small muted' }, 'メルカリの出品画面（' + ad.sellUrl + '）を開いてから押してください。入っている欄は変えません。最後の『出品する』はご自身で押してください。'),
      h('div', { class: 'row' },
        h('button', { type: 'button', class: 'ghost', onclick: () => opts.onCopy(I.copyText(read(), ad.FIELDS), '全部の項目') }, '全部まとめてコピー'),
        h('button', { type: 'button', class: 'ghost', onclick: () => opts.onDownload(chosenImages()) }, '写真を保存')
      )
    );
    if (mode !== 'copy') {
      const saveBtn = h('button', { type: 'button' }, mode === 'new' ? 'ライブラリに登録する' : '変更を保存する');
      saveBtn.addEventListener('click', () => opts.onSave(read(), images.filter((x) => x.on), saveBtn));
      children.push(saveBtn);
      if (mode === 'edit')
        children.push(h('button', { type: 'button', class: 'ghost danger', onclick: () => opts.onDelete(read()) }, 'この商品を削除する'));
    }
    box.append(...children);
    renderImages();
    counts();
    renderIssues();

    return {
      read,
      images: () => images,
      setFillEnabled: (on) => {
        fillBtn.disabled = !on;
        fillBtn.title = on ? '' : 'メルカリの出品画面を開くと押せます';
        fillHint.hidden = on;
      },
    };
  }

  const api = { createEditor, h };
  root.FrimaEditor = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
