/*
 * ポップアップの「確認・修正」画面と、商品データ（サーバーに送る形）の行き来。DOM は使わない。
 */
(function (root) {
  'use strict';

  const CURRENCIES = ['CNY', 'KRW', 'USD', 'EUR', 'GBP', 'JPY', 'HKD', 'TWD'];
  const SOLD_OUT = '（品切れ）';
  const COLOR_RE = /颜色|色|color|colour|カラー|색상|컬러|couleur|colore/i;
  const SIZE_RE = /尺码|尺寸|码|サイズ|size|사이즈|taille|taglia/i;

  /**
   * 拡張で取れた結果（タオバオ等の専用読み取り）とサーバーの AI の結果から、使う方を決める。
   * - 専用読み取りで全部取れていれば、それを使う（AI の費用がかからない）
   * - そうでなければ AI の結果を使い、AI が画像を見つけられなければ専用読み取りの画像を使う
   */
  function chooseProduct(siteProduct, serverProduct) {
    if (siteProduct && siteProduct.complete) return siteProduct;
    if (!serverProduct) return siteProduct || null;
    const p = Object.assign({}, serverProduct);
    if ((!p.images || !p.images.length) && siteProduct && siteProduct.images && siteProduct.images.length) {
      p.images = siteProduct.images.slice();
    }
    if (siteProduct && !p.itemId && siteProduct.itemId) p.itemId = siteProduct.itemId;
    if (siteProduct && !p.shopName && siteProduct.shopName) p.shopName = siteProduct.shopName;
    p.complete = !!(p.title && p.price && p.images && p.images.length);
    return p;
  }

  const lines = (s) =>
    String(s || '')
      .split(/\r?\n/)
      .map((x) => x.trim())
      .filter(Boolean);

  function valueLines(values) {
    return values.map((v) => v.name + (v.disabled ? SOLD_OUT : '')).join('\n');
  }

  /** 商品データ → 画面の入力欄の値 */
  function formFromProduct(p) {
    const colors = [];
    const sizes = [];
    const specs = (p.specs || []).map((s) => `${s.name}: ${s.value}`);
    for (const g of p.skus || []) {
      if (COLOR_RE.test(g.name)) colors.push(...g.values);
      else if (SIZE_RE.test(g.name)) sizes.push(...g.values);
      else specs.push(`${g.name}: ${g.values.map((v) => v.name).join(' / ')}`);
    }
    const currency = p.price && CURRENCIES.includes(p.price.currency) ? p.price.currency : 'CNY';
    return {
      title: p.title || '',
      priceMin: p.price ? String(p.price.min) : '',
      priceMax: p.price && p.price.max !== p.price.min ? String(p.price.max) : '',
      currency,
      colors: valueLines(colors),
      sizes: valueLines(sizes),
      specs: specs.join('\n'),
      images: (p.images || []).map((url) => ({ url, keep: true })),
    };
  }

  function parseValues(text) {
    return lines(text).map((l) => {
      const disabled = l.endsWith(SOLD_OUT);
      return { name: disabled ? l.slice(0, -SOLD_OUT.length).trim() : l, image: '', disabled };
    });
  }

  /** 画面の入力欄の値 → 商品データ（元の商品の source / itemId / url は引き継ぐ） */
  function productFromForm(form, base) {
    base = base || {};
    const min = parseFloat(String(form.priceMin).replace(/,/g, ''));
    const maxRaw = parseFloat(String(form.priceMax).replace(/,/g, ''));
    const price =
      Number.isFinite(min) && min > 0
        ? {
            min: Number.isFinite(maxRaw) && maxRaw > 0 ? Math.min(min, maxRaw) : min,
            max: Number.isFinite(maxRaw) && maxRaw > 0 ? Math.max(min, maxRaw) : min,
            currency: CURRENCIES.includes(form.currency) ? form.currency : 'CNY',
            raw: '',
          }
        : null;
    const skus = [];
    const colors = parseValues(form.colors);
    const sizes = parseValues(form.sizes);
    if (colors.length) skus.push({ name: 'カラー', values: colors });
    if (sizes.length) skus.push({ name: 'サイズ', values: sizes });
    const specs = lines(form.specs)
      .map((l) => {
        const i = l.search(/[:：]/);
        return i > 0 ? { name: l.slice(0, i).trim(), value: l.slice(i + 1).trim() } : null;
      })
      .filter((s) => s && s.name && s.value);
    const images = (form.images || []).filter((i) => i.keep).map((i) => i.url);
    const title = String(form.title || '').trim();
    return {
      source: base.source || 'unknown',
      itemId: base.itemId || '',
      url: base.url || '',
      shopName: base.shopName || '',
      title,
      price,
      skus,
      specs,
      images,
      descImages: (base.descImages || []).filter((u) => images.includes(u)),
      // BUYMA に入れる画像の候補（正方形にする範囲・見本・使うかどうか）
      imagePlan: Array.isArray(base.imagePlan) ? base.imagePlan : null,
      complete: !!(title && price && images.length),
      warnings: [],
    };
  }

  /**
   * 商品IDがないサイト（タオバオ以外）では、URL から作った8文字の目印を商品IDにする。
   * サーバーに送る前に入れておくので、画像ZIPのファイル名と CSV の画像ファイル名がそろう。
   */
  function ensureItemId(p, hash) {
    if (!p.itemId) p.itemId = hash(p.url);
    return p;
  }

  /** 「全部まとめてコピー」用の文章 */
  function listingText(fields) {
    const order = [
      ['title', 'タイトル'],
      ['priceJpy', '価格（円）'],
      ['category', 'カテゴリー候補'],
      ['brand', 'ブランド'],
      ['colors', '色'],
      ['sizes', 'サイズ'],
      ['material', '素材'],
      ['shippingMethod', '配送方法'],
    ];
    const out = order.filter(([k]) => fields[k]).map(([k, label]) => `${label}：${fields[k]}`);
    if (fields.description) out.push('', '商品コメント：', fields.description);
    return out.join('\n');
  }

  /**
   * 配送方法の初めの選択：最後に選んだもの → サーバーの設定（登録済みの名前と完全に同じときだけ）→ 未選択。
   * 名前が一致しないものを勝手に選ばない。
   */
  function pickShipping(list, last, serverValue) {
    const names = Array.isArray(list) ? list : [];
    if (last && names.includes(last)) return last;
    if (serverValue && names.includes(serverValue)) return serverValue;
    return '';
  }

  /** 出品データのお知らせを、重さごとに分ける */
  /**
   * 販売価格の計算式（サーバーの priceExpr.ts と同じ決まり）。送料を選び直したとき、その場で計算し直すのに使う。
   * x＝表示価格（円）、元＝仕入れ先の値段そのまま、送料＝選んだ送料（円）。eval は使わない。
   */
  function normalizePriceExpr(raw) {
    let s = String(raw == null ? '' : raw)
      .normalize('NFKC')
      .replace(/タオバオ原価|淘宝原価|原価|元値|元/g, 'c')
      .replace(/送料/g, 's')
      .replace(/[×xＸX✕]/g, (c) => (c === 'x' || c === 'X' ? 'x' : '*'))
      .replace(/[÷]/g, '/')
      .replace(/[−ー―‐]/g, '-')
      .replace(/,/g, '')
      .replace(/\s+/g, '')
      .replace(/表示価格|価格|円/g, (m) => (m === '円' ? '' : 'x'));
    if (!s) return '';
    if (/^[0-9.]+$/.test(s)) return 'x+' + s;
    if (/^[+\-*/]/.test(s)) s = 'x' + s;
    return s;
  }
  function evalPriceExpr(raw, x, vars) {
    const v = vars || {};
    const s = normalizePriceExpr(raw);
    if (!s) throw new Error('計算式が空です');
    const toks = s.match(/[0-9.]+|[xcs+\-*/()]|./g) || [];
    let p = 0;
    const expr = () => {
      let a = term();
      while (toks[p] === '+' || toks[p] === '-') {
        const op = toks[p++];
        const b = term();
        a = op === '+' ? a + b : a - b;
      }
      return a;
    };
    const term = () => {
      let a = factor();
      while (toks[p] === '*' || toks[p] === '/') {
        const op = toks[p++];
        const b = factor();
        if (op === '/' && b === 0) throw new Error('0 で割ることはできません');
        a = op === '*' ? a * b : a / b;
      }
      return a;
    };
    const factor = () => {
      const t = toks[p++];
      if (t == null) throw new Error('式が途中で終わっています');
      if (/^[0-9.]+$/.test(t)) return Number(t);
      if (t === 'x') return x;
      if (t === 'c') {
        if (!(Number(v.c) > 0)) throw new Error('「元」（仕入れ先の値段）がわかりません');
        return Number(v.c);
      }
      if (t === 's') {
        if (!(Number(v.s) > 0)) throw new Error('送料を判定できませんでした。送料を選んでください');
        return Number(v.s);
      }
      if (t === '-') return -factor();
      if (t === '(') {
        const a = expr();
        if (toks[p] !== ')') throw new Error('かっこが閉じていません');
        p++;
        return a;
      }
      throw new Error('式に使えない文字があります（' + t + '）');
    };
    const out = expr();
    if (p !== toks.length || !Number.isFinite(out)) throw new Error('式が正しくありません');
    return out;
  }
  /** サーバーが返した計算の材料（priceCalc）と、選んだ送料から、販売価格（円）を出す */
  function recalcPrice(calc, shippingJpy) {
    if (!calc || !calc.expr) return null;
    const sale = evalPriceExpr(calc.expr, Number(calc.x), { c: Number(calc.c), s: shippingJpy });
    if (!(sale > 0)) throw new Error('計算式の答えが 0 円以下になりました');
    const r = Number(calc.roundTo) >= 1 ? Number(calc.roundTo) : 1;
    return Math.ceil(sale / r) * r;
  }

  function noticeItems(l) {
    const out = [];
    if (l.priceError) out.push({ level: 'error', text: '【価格を判定できませんでした】' + l.priceError });
    if (l.priceWarning) out.push({ level: 'warning', text: '【価格】' + l.priceWarning });
    for (const i of l.issues || []) {
      const tag = i.level === 'error' ? '【要修正】' : i.level === 'info' ? '【参考】' : '【確認】';
      out.push({ level: i.level, text: tag + i.message });
    }
    for (const c of l.cautions || []) out.push({ level: 'warning', text: '【確認】' + c });
    if ((l.missing || []).length) out.push({ level: 'info', text: '【ページに情報がなかった項目】' + l.missing.join('・') });
    for (const f of l.fixes || []) out.push({ level: 'fixed', text: '【自動で直しました】' + f });
    const order = { error: 0, warning: 1, info: 2, fixed: 3 };
    return out.sort((a, b) => order[a.level] - order[b.level]);
  }

  /** BUYMA の数え方の文字数（半角は1、全角は2） */
  function buymaLength(s) {
    let n = 0;
    for (const c of Array.from(String(s || ''))) {
      const code = c.codePointAt(0);
      n += code <= 0x7e || (code >= 0xff61 && code <= 0xff9f) ? 1 : 2;
    }
    return n;
  }

  /** BUYMA の出品画面に入れる値（「BUYMAに反映」用） */
  /**
   * 買付先メモに入れる URL。タオバオ・天猫は、追跡用の長い文字を外して商品番号だけにする
   * （例：https://item.taobao.com/item.htm?id=123）。ほかのサイトはそのまま。
   */
  function cleanSourceUrl(url) {
    try {
      const u = new URL(url);
      if (/(^|\.)(taobao\.com|tmall\.com|tmall\.hk)$/.test(u.hostname) && u.searchParams.get('id')) {
        return u.origin + u.pathname + '?id=' + u.searchParams.get('id');
      }
      return u.href;
    } catch (e) {
      return '';
    }
  }

  function siteName(url) {
    try {
      const h = new URL(url).hostname;
      if (/(^|\.)tmall\.(com|hk)$/.test(h)) return '天猫';
      if (/(^|\.)taobao\.com$/.test(h)) return 'タオバオ';
      return h.replace(/^www\./, '');
    } catch (e) {
      return '';
    }
  }

  /** 「A / B / C」の文字でも配列でも、名前の一覧にする */
  function listOf(v) {
    const arr = Array.isArray(v) ? v : String(v || '').split(/\s*[\/／、,，\n]\s*/);
    return arr.map((x) => String(x).trim()).filter(Boolean);
  }

  /**
   * 買付先ショップ名：いつも「ブランド名＋正規販売店」（例：MAMC正規販売店）。
   * ブランドがわからなければ、仕入れ先の店名から「旗舰店」などを外したもの（英数字のときだけ）を使う。どちらもなければ空。
   */
  function shopLabel(brand, shopName) {
    let b = String(brand || '').replace(/[（(].*?[)）]/g, '').trim();
    if (!b) {
      const s = String(shopName || '').replace(/官方旗舰店|旗舰店|官方店|专卖店|专营店|旗艦店|直营店|店$/g, '').trim();
      if (/^[A-Za-z0-9][A-Za-z0-9 &.'\-]*$/.test(s)) b = s;
    }
    return b ? b + '正規販売店' : '';
  }

  function buymaValues(listing, product) {
    const l = listing || {};
    const p = product || {};
    const price = Number(l.priceJpy);
    const memo = [];
    if (p.url) memo.push('仕入れ先：' + p.url);
    if (p.price && p.price.min) memo.push(`仕入れ値：${p.price.min}${p.price.max && p.price.max !== p.price.min ? '〜' + p.price.max : ''} ${p.price.currency || ''}`.trim());
    if (memo.length) memo.push('（ラク出品で作成）');
    return {
      title: l.title || '',
      description: l.description || '',
      price: Number.isFinite(price) && price > 0 ? String(Math.round(price)) : '',
      shopName: shopLabel(l.brand, p.shopName),
      memo: memo.join('\n'),
      sizeNote: l.sizeNote || '',
      brand: l.brand || '',
      category: l.category || '',
      shipping: l.shippingMethod || '',
      // タグを選ぶときに見る文字（この中に出てくる言葉のタグだけ付ける）
      tagText: [l.title, l.description, l.material, l.sizeNote, l.category].filter(Boolean).join('\n'),
      // 買付数量（毎回この数を入れる）
      quantity: 10,
      // 色・サイズの表に入れる名前（日本語）
      colors: listOf(l.colors),
      sizes: listOf(l.sizes),
      // 買付先メモ（URL などを残しておく欄。出品リストから探すのに使える）
      sourceUrl: cleanSourceUrl(p.url || ''),
      sourceName: p.shopName || siteName(p.url || ''),
      sourceNote: memo.length ? memo.filter((m) => m.startsWith('仕入れ値')).join('') : '',
    };
  }

  /** BUYMA 本体（www.buyma.com）だけ。BUYMA Partners やお試し環境などの別の画面は出品画面ではない */
  function isBuymaUrl(url) {
    try {
      return /^(www\.)?buyma\.com$/.test(new URL(url).hostname);
    } catch (e) {
      return false;
    }
  }

  // ---- メルカリ（個人の通常出品） ----
  // 仕入れて手元にある商品を出品する前提（メルカリは手元にない商品の出品を禁止している）
  const MERCARI_TITLE_MAX = 40;
  const MERCARI_DESCRIPTION_MAX = 1000;

  function isMercariUrl(url) {
    try {
      const u = new URL(url);
      return u.hostname === 'jp.mercari.com' && /^\/sell(\/|$)/.test(u.pathname);
    } catch (e) {
      return false;
    }
  }

  /** 1文字ずつ数えて上限で切る（区切りがあればそこで切る） */
  function fitChars(text, max) {
    const t = String(text || '').replace(/\s+/g, ' ').trim();
    const chars = Array.from(t);
    if (chars.length <= max) return t;
    const cut = chars.slice(0, Math.max(0, max)).join('');
    const m = cut.match(/^(.*)[\s　\/／・|｜【】「」()（）-]/);
    return (m && Array.from(m[1]).length >= max * 0.6 ? m[1] : cut).trim();
  }

  function fitText(text, max) {
    const t = String(text || '').trim();
    const chars = Array.from(t);
    if (chars.length <= max) return t;
    const cut = chars.slice(0, max).join('');
    const at = cut.lastIndexOf('\n');
    return (at >= max * 0.6 ? cut.slice(0, at) : cut).trim();
  }

  /**
   * メルカリは1つの出品に1つのサイズ・色しか付けられないので、組み合わせごとに1件ずつ出品する。
   * 色が2つ以上あれば「色×サイズ」、サイズだけなら「サイズ」、色だけなら「色」ごと。どちらもなければ1件。
   */
  function mercariVariants(listing) {
    const l = listing || {};
    const colors = listOf(l.colors);
    const sizes = listOf(l.sizes);
    const multiColor = colors.length > 1;
    const out = [];
    const cs = multiColor ? colors : [colors[0] || ''];
    const ss = sizes.length ? sizes : [''];
    for (const c of cs) {
      for (const sz of ss) {
        const key = [c, sz].filter(Boolean).join(' / ');
        // 画像の左上に入れる文字：サイズ（色が2つ以上なら色も）
        const label = [multiColor ? c : '', sz].filter(Boolean).join(' ');
        out.push({ key, color: c, size: sz, label });
      }
    }
    return out;
  }

  function vs0multi(l) {
    return listOf(l.colors).length > 1;
  }

  function sizeWord(size) {
    if (!size) return '';
    return /サイズ$|size$/i.test(size) ? size : size + 'サイズ';
  }

  /**
   * メルカリの出品画面に入れる値。variant を渡すと、商品名の後ろにサイズ（と色）を付け、
   * 説明文の先頭に「この出品のサイズ」を書く。
   */
  function mercariValues(listing, product, variant, opts) {
    const l = listing || {};
    const m = l.mercari || {};
    const o = opts || {};
    const v = variant || null;
    const suffix = v ? [v.size ? sizeWord(v.size) : '', mercariVariants(l).some((x) => x.color && x.color !== v.color) ? v.color : ''].filter(Boolean).join(' ') : '';
    const baseTitle = m.title || l.title || '';
    const title = suffix
      ? fitChars(baseTitle, MERCARI_TITLE_MAX - Array.from(suffix).length - 1) + ' ' + suffix
      : fitChars(baseTitle, MERCARI_TITLE_MAX);
    const head = [];
    if (v && v.color && v.size && vs0multi(l)) head.push(`【この出品】${v.color} / ${v.size}`);
    else if (v && v.size) head.push(`【この出品のサイズ】${v.size}`);
    else if (v && v.color) head.push(`【この出品のカラー】${v.color}`);
    const vs = mercariVariants(l);
    if (head.length && vs.length > 1) {
      const kinds = [vs.some((x) => x.size && x.size !== (v && v.size)) ? 'サイズ' : '', vs.some((x) => x.color && x.color !== (v && v.color)) ? 'カラー' : ''].filter(Boolean).join('・');
      head.push(`ほかの${kinds || 'サイズ'}は別の出品で出しています。`);
    }
    const footer = String(o.footer || '').trim();
    const room = MERCARI_DESCRIPTION_MAX - (head.length ? Array.from(head.join('\n')).length + 2 : 0) - (footer ? Array.from(footer).length + 2 : 0);
    const body = fitText(m.description || l.description || '', Math.max(100, room));
    const description = fitText([head.join('\n'), body, footer].filter(Boolean).join('\n\n'), MERCARI_DESCRIPTION_MAX);
    const price = Number(m.priceJpy);
    return {
      title,
      description,
      price: Number.isFinite(price) && price >= 300 ? String(Math.round(price)) : '',
      condition: m.condition || '新品、未使用',
      shippingPayer: '送料込み(出品者負担)',
      shippingMethod: m.shippingMethod || '',
      shippingFrom: o.shippingFrom || '',
      shippingDays: o.shippingDays || '',
      category: m.category || '',
      label: v ? v.label : '',
    };
  }

  /** カテゴリの候補の中から、名前がはっきり合うものの番号（なければ -1）。AI に聞く前に試す */
  function localCategoryPick(options, want) {
    const norm = (s) => String(s || '').normalize('NFKC').replace(/[\s　]+/g, '').toLowerCase();
    const w = norm(want);
    if (!w) return -1;
    const list = (options || []).map(norm);
    const exact = list.map((t, i) => (t === w ? i : -1)).filter((i) => i >= 0);
    if (exact.length === 1) return exact[0];
    const part = list.map((t, i) => (t && (t.includes(w) || w.includes(t)) ? i : -1)).filter((i) => i >= 0);
    return part.length === 1 ? part[0] : -1;
  }

  /** 「レディースファッション > ボトムス > スカート」を段ごとに分ける */
  function categorySegments(path) {
    return String(path || '')
      .split(/\s*[>＞›»\/／]\s*/)
      .map((s) => s.trim())
      .filter(Boolean);
  }

  const api = { isMercariUrl, mercariVariants, mercariValues, fitChars, MERCARI_TITLE_MAX, MERCARI_DESCRIPTION_MAX, shopLabel, normalizePriceExpr, evalPriceExpr, recalcPrice, localCategoryPick, categorySegments, buymaValues, cleanSourceUrl, isBuymaUrl, buymaLength, CURRENCIES, chooseProduct, formFromProduct, productFromForm, ensureItemId, listingText, pickShipping, noticeItems };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.BuymaProductForm = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
