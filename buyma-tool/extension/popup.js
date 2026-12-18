const $ = (id) => document.getElementById(id);
const api = BuymaApi.createApi();
const PF = BuymaProductForm;
let TITLE_MAX = 60; // サーバー（/api/me の titleMax）から上書きする

let product = null; // 確認・修正した商品データ
let listing = null; // サーバーで作った出品データ
let tab = null;
let settings = null; // 拡張機能の設定（配送方法・透かしなど）

function el(tag, attrs, text) {
  const e = document.createElement(tag);
  Object.assign(e, attrs || {});
  if (text != null) e.textContent = text;
  return e;
}
// ---- 今どうなっているか（作業中・完了・エラー）を、画面の上にはっきり出す ----
let busyNow = false;
let imagesBusy = false;
let tabChangedWhileBusy = false;
function setStatus(text, kind) {
  const s = $('status');
  const k = kind || (busyNow ? 'busy' : 'info');
  s.className = 'status ' + k;
  s.hidden = !text;
  s.textContent = text || '';
  if (text && (k === 'done' || k === 'error')) s.scrollIntoView({ block: 'nearest' });
}
/** 作業を始める：ボタンを「○○中…」にして押せなくし、上に「作業中」を出す */
function begin(btn, busyLabel, text) {
  busyNow = true;
  btn.dataset.label = btn.dataset.label || btn.textContent;
  btn.textContent = busyLabel;
  btn.disabled = true;
  setStatus(text, 'busy');
}
/** 作業が終わった：ボタンを元に戻し、上に「完了」か「エラー」をはっきり出す */
function finish(btn, ok, text) {
  busyNow = false;
  // 作業中にタブを切り替えていたら、作業が終わってから切り替え先の画面に合わせる
  if (tabChangedWhileBusy && !imagesBusy) setTimeout(followActiveTab, 0);
  if (btn.dataset.label) btn.textContent = btn.dataset.label;
  btn.disabled = false;
  setStatus(text, ok ? 'done' : 'error');
}
const yen = (n) => (n == null ? '' : `¥${Number(n).toLocaleString('ja-JP')}`);

// ---- 画面を開いている間の状態（ポップアップを閉じても同じタブなら残す） ----
const stateKey = () => 'popup:' + (tab ? tab.url : '');
async function saveState() {
  try {
    if (product) product = PF.productFromForm(readForm(), product);
    if (listing) Object.assign(listing, readListingFields());
    await chrome.storage.session.set({ [stateKey()]: { product, listing } });
    // BUYMA の出品画面（別のタブ）で「BUYMAに反映」に使うため、最後に作った出品データを残す
    if (listing) await chrome.storage.local.set({ lastForBuyma: { listing, product, savedAt: Date.now() } });
  } catch (e) {}
}
async function loadState() {
  try {
    const s = (await chrome.storage.session.get(stateKey()))[stateKey()];
    if (s) {
      product = s.product;
      listing = s.listing;
    }
  } catch (e) {}
}

// ---- ログイン状態 ----
// サーバーで「使えるアカウント」と確認できたときだけ true（お金を払っている、または無料お試し中）
let accountActive = false;
let inactiveMessage = 'ご利用には登録が必要です（無料お試しあり）。右上の「設定」から「ログインして連携する」を押してください。';

function requireActive() {
  if (accountActive) return true;
  setStatus(inactiveMessage);
  return false;
}

async function loadAccount() {
  accountActive = false;
  const auth = await api.getAuth();
  if (!auth) {
    $('account').textContent = 'ログインしていません。右上の「設定」から「ログインして連携する」を押すと使えるようになります（無料お試しあり）。';
    $('generate').disabled = true;
    return;
  }
  try {
    const me = await api.me();
    const a = me.allowance || {};
    if (me.titleMax > 0) TITLE_MAX = me.titleMax;
    accountActive = me.active === true;
    // ログインの確認が終わる前にボタンを押したときの、古いお知らせを消す
    if (accountActive && $('status').textContent === inactiveMessage) setStatus('');
    if (!accountActive) inactiveMessage = me.inactiveReason || inactiveMessage;
    $('account').textContent =
      `${me.email}｜${me.planName || me.plan}｜` + (a.unlimited ? `今月 ${a.used ?? 0} 件（無制限）` : `残り ${a.remaining ?? '-'} / ${a.limit ?? '-'} 件`) + (a.reason ? `（${a.reason}）` : '');
    $('generate').disabled = a.allowed === false;
    const sel = $('template');
    sel.replaceChildren(el('option', { value: '' }, '（いつも使うテンプレート）'));
    for (const t of me.templates || []) {
      const o = el('option', { value: t.id }, t.name);
      if (t.is_default) o.selected = true;
      sel.append(o);
    }
  } catch (e) {
    $('account').textContent = e.message;
    $('generate').disabled = e.status === 401;
  }
}

// ---- 1. 読み取った内容の確認・修正 ----
let formImages = [];

function renderForm(p) {
  $('confirm').hidden = false;
  $('tools').hidden = false;
  const f = PF.formFromProduct(p);
  $('fTitle').value = f.title;
  $('fPriceMin').value = f.priceMin;
  $('fPriceMax').value = f.priceMax;
  $('fCurrency').value = f.currency;
  $('fColors').value = f.colors;
  $('fSizes').value = f.sizes;
  $('fSpecs').value = f.specs;
  formImages = f.images;
  renderImages();
  $('warnings').replaceChildren(...(p.warnings || []).map((w) => el('li', null, w)));
  $('vision').hidden = !!p.complete;
}

/** BUYMA に入れる画像（正方形にしたもの）だけを並べる。元の画像（途中で切れているもの）は見せない */
const BUYMA_IMAGE_MAX = 20;
function renderImages() {
  const plan = product && product.imagePlan;
  if (!plan) {
    $('imgcount').textContent = '';
    $('images').replaceChildren();
    $('prepareImages').hidden = !(product && product.images && product.images.length);
    return;
  }
  $('prepareImages').hidden = true;
  const used = plan.filter((x) => x.keep).length;
  $('imgcount').textContent = `（使う ${Math.min(used, BUYMA_IMAGE_MAX)}枚 / BUYMA は${BUYMA_IMAGE_MAX}枚まで）`;
  let n = 0;
  $('images').replaceChildren(
    ...plan.map((item, i) => {
      const order = item.keep ? ++n : 0;
      const over = order > BUYMA_IMAGE_MAX;
      const box = el('label', { className: 'imgpick' + (item.keep && !over ? '' : ' off'), title: item.keep ? (over ? '20枚を超えるので入りません' : `${order}枚目`) : '使わない' });
      const cb = el('input', { type: 'checkbox', checked: item.keep });
      cb.setAttribute('aria-label', `${i + 1}番目の画像を使う`);
      cb.addEventListener('change', () => {
        item.keep = cb.checked;
        renderImages();
        saveState();
      });
      const ja = item.thumbJa && item.texts && item.texts.length && item.translate !== false;
      box.append(cb, el('img', { src: ja ? item.thumbJa : item.thumb, alt: '' }));
      if (item.thumbJa && item.texts && item.texts.length) {
        const t = el('button', { type: 'button', className: 'jaflag' + (item.translate === false ? ' off' : ''), title: item.translate === false ? '元の文字のまま（押すと日本語に書き換える）' : '日本語に書き換えています（押すと元の文字に戻す）' }, item.translate === false ? '原' : '訳');
        t.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          item.translate = item.translate === false;
          renderImages();
          saveState();
        });
        box.append(t);
      }
      return box;
    })
  );
}

/**
 * 画像の中の外国語（中国語など）を日本語に書き換える。
 * 文字の読み取りは拡張機能の中で行い（無料）、読み取った文字だけをサーバーで訳す（画像は送らない）。
 */
async function translateImagePlan() {
  const plan = product && product.imagePlan;
  if (!plan || !plan.length || !accountActive) return;
  let ocr = null;
  try {
    setStatus('【4/4】画像の中の文字を読み取っています…');
    ocr = await RakuImageText.createOcr(chrome.runtime.getURL(''));
    await BuymaImages.ocrPlan(plan, (c) => ocr.recognize(c), (i, n) => setStatus(`【4/4】画像の中の文字を読み取っています… ${i}/${n}`));
    // 訳す行を集める（同じ文字は1回だけ訳す）
    const lines = [];
    for (const it of plan) for (const l of it.ocr || []) if (RakuImageText.needsTranslation(l.text, l.confidence) && !lines.includes(l.text)) lines.push(l.text);
    if (!lines.length) {
      setStatus('画像の中に、書き換える外国語は見つかりませんでした');
      return;
    }
    setStatus(`【4/4】画像の中の文字（${lines.length}か所）を日本語にしています…`);
    const { ja } = await api.imageText(product.title || '', lines.slice(0, 300));
    const dict = new Map(lines.map((l, i) => [l, (ja && ja[i]) || '']));
    const changed = [];
    for (const it of plan) {
      it.texts = (it.ocr || [])
        .filter((l) => dict.get(l.text) && dict.get(l.text) !== l.text)
        .map((l) => ({ x: l.x, y: l.y, w: l.w, h: l.h, ja: dict.get(l.text) }));
      if (it.texts.length) changed.push(it);
      delete it.ocr;
    }
    if (changed.length) await BuymaImages.rethumb(changed, 120);
    renderImages();
    await saveState();
    setStatus(changed.length ? `${changed.length}枚の画像の文字を日本語に書き換えました。「訳」を押すと元の文字に戻せます` : '書き換える文字はありませんでした');
  } catch (e) {
    setStatus('画像の文字を日本語にできませんでした（画像はそのまま使えます）：' + e.message);
  } finally {
    if (ocr) ocr.terminate().catch(() => {});
  }
}

/** 元の画像から、BUYMA に入れる画像の候補を作る（つなぎ直し・人ごとに分ける・正方形）。最大30枚、最初の20枚を使う */
async function prepareImagePlan() {
  if (!product || !product.images || !product.images.length) return;
  $('prepareImages').disabled = true;
  imagesBusy = true; // 画像を作っている間にタブを切り替えても、最後まで作る
  try {
    setStatus('BUYMA に入れる画像を作っています…（数秒〜20秒ほど）');
    const { items } = await BuymaImages.planImages(
      product.images,
      { descUrls: product.descImages || [], limit: 30, thumbPx: 120 },
      (i, n) => setStatus(`【3/4】BUYMA に入れる画像を作っています… ${i}/${n}`)
    );
    items.forEach((x, i) => (x.keep = i < BUYMA_IMAGE_MAX));
    product.imagePlan = items;
    renderImages();
    await saveState();
    if (settings.translateImageText && items.length) await translateImagePlan();
    setStatus(items.length ? `画像を${Math.min(items.length, BUYMA_IMAGE_MAX)}枚用意しました。違う画像はチェックを外すと、次の候補が繰り上がります` : '画像を作れませんでした');
  } catch (e) {
    setStatus('画像を作れませんでした：' + e.message);
  } finally {
    $('prepareImages').disabled = false;
    imagesBusy = false;
    if (tabChangedWhileBusy && !busyNow) setTimeout(followActiveTab, 0);
  }
}

/** 画像の置き場所への許可がすでにあれば、すぐに候補を作る（なければボタンを出す） */
async function autoPrepareImages() {
  if (!product || product.imagePlan || !product.images || !product.images.length) return renderImages();
  const origins = imageOrigins(product.images);
  const ok = !origins.length || (await chrome.permissions.contains({ origins }));
  if (ok) await prepareImagePlan();
  else renderImages();
}

function imageOrigins(urls) {
  return Array.from(
    new Set(
      (urls || [])
        .map((u) => {
          try {
            return new URL(u);
          } catch (e) {
            return null;
          }
        })
        .filter((u) => u && !FIXED_IMAGE_HOSTS.test(u.hostname))
        .map((u) => u.origin + '/*')
    )
  );
}

/** 使う画像（チェックあり・上から20枚まで）を、本番の大きさで作る */
async function buildChosenImages(p, s, onProgress) {
  const opts = { maxPx: s.imageMaxPx, quality: s.jpegQuality, watermark: s.watermarkEnabled ? s.watermarkText : '', limit: BUYMA_IMAGE_MAX, descUrls: p.descImages || [] };
  if (Array.isArray(p.imagePlan) && p.imagePlan.length) {
    const chosen = p.imagePlan.filter((x) => x.keep).slice(0, BUYMA_IMAGE_MAX);
    return BuymaImages.renderPlan(chosen, p.itemId, opts, onProgress);
  }
  return BuymaImages.buildImageFiles(p.images, p.itemId, opts, onProgress);
}

function readForm() {
  return {
    title: $('fTitle').value,
    priceMin: $('fPriceMin').value,
    priceMax: $('fPriceMax').value,
    currency: $('fCurrency').value,
    colors: $('fColors').value,
    sizes: $('fSizes').value,
    specs: $('fSpecs').value,
    images: formImages,
  };
}

// ---- 2. BUYMA に貼る内容（項目ごとにコピー） ----
const FIELDS = [
  { key: 'title', label: 'タイトル', type: 'input' },
  { key: 'description', label: '商品コメント', type: 'textarea' },
  { key: 'priceJpy', label: '価格（円）', type: 'number' },
  { key: 'category', label: 'カテゴリー候補', type: 'input' },
  { key: 'brand', label: 'ブランド', type: 'input' },
  { key: 'colors', label: '色', type: 'input' },
  { key: 'sizes', label: 'サイズ', type: 'input' },
  { key: 'material', label: '素材', type: 'input' },
  { key: 'shippingMethod', label: '配送方法', type: 'shipping' },
];

const BREAKDOWN_LABELS = [
  ['productJpy', '仕入れ値（円換算）'],
  ['agentFeeJpy', '代行手数料'],
  ['domesticShippingJpy', '現地の送料'],
  ['dutyJpy', '関税など'],
  ['internationalShippingJpy', '国際送料'],
  ['otherCostJpy', 'その他'],
  ['totalCostJpy', '費用の合計'],
  ['buymaFeeJpy', 'BUYMA手数料'],
  ['profitJpy', '利益'],
];

function fieldValue(l, key) {
  const v = l[key];
  if (Array.isArray(v)) return v.join(' / ');
  return v == null ? '' : String(v);
}

function updateTitleCount() {
  const input = $('l-title');
  if (!input) return;
  const n = PF.buymaLength(input.value);
  $('titleCount').textContent = `半角換算 ${n} / ${TITLE_MAX}文字（全角は2文字）`;
  $('titleCount').className = 'small' + (n > TITLE_MAX ? ' over' : '');
}

async function copyText(text, label) {
  try {
    await navigator.clipboard.writeText(text);
    setStatus(`${label}をコピーしました`);
  } catch (e) {
    setStatus('コピーできませんでした');
  }
}

function renderListing(l) {
  $('listing').hidden = false;
  $('fields').replaceChildren(
    ...FIELDS.map((f) => {
      const id = 'l-' + f.key;
      const wrap = el('div', { className: 'field' });
      const head = el('div', { className: 'field-head' });
      const label = el('label', { htmlFor: id }, f.label);
      if (f.key === 'title') label.append(' ', el('span', { id: 'titleCount', className: 'small' }));
      const btn = el('button', { type: 'button', className: 'copy' }, 'コピー');
      btn.addEventListener('click', () => copyText($(id).value, f.label));
      head.append(label, btn);
      if (f.type === 'shipping') {
        wrap.append(head, ...shippingControl(id, fieldValue(l, f.key)));
        return wrap;
      }
      const input =
        f.type === 'textarea'
          ? el('textarea', { id, rows: 8 })
          : el('input', { id, type: f.type === 'number' ? 'number' : 'text' });
      if (f.type === 'number') input.min = '1';
      input.value = fieldValue(l, f.key);
      if (f.key === 'title') input.addEventListener('input', updateTitleCount);
      input.addEventListener('change', saveState);
      wrap.append(head, input);
      return wrap;
    })
  );
  updateTitleCount();
  renderShipping(l);

  const b = l.breakdown;
  $('breakdownBox').hidden = !b;
  if (b) {
    const rows = BREAKDOWN_LABELS.filter(([k]) => b[k] != null).map(([k, label]) => {
      const tr = el('tr');
      tr.append(el('td', null, label), el('td', null, yen(b[k])));
      return tr;
    });
    const fx = el('tr');
    fx.append(el('td', null, '為替（上乗せ後）'), el('td', null, `1 = ${b.effectiveFxRate}円`));
    rows.push(fx);
    $('breakdown').replaceChildren(...rows);
  }
  $('issues').replaceChildren(...PF.noticeItems(l).map((n) => el('li', { className: 'lv-' + n.level }, n.text)));
}

/**
 * 送料の区分（計算式の「送料」）。自動で決めた区分を出し、違っていれば選び直せる（その場で価格を計算し直す）。
 * 決められなかったときは、赤く「価格を判定できませんでした」と出す。
 */
const SHIP_TIERS = [
  [900, '900円（タンクトップ・半袖Tシャツなど）'],
  [1400, '1400円（カットソー・ワンピースなど）'],
  [1600, '1600円（パーカー・トレーナー・パンツ・スカートなど）'],
  [2000, '2000円（ジャケット・靴など）'],
];
function renderShipping(l) {
  const box = $('shipBox');
  const sh = l.shipping;
  box.hidden = !(sh && sh.used);
  if (box.hidden) return box.replaceChildren();
  const unknown = !sh.jpy;
  box.className = unknown ? 'shipbox bad' : 'shipbox';
  const sel = el('select', { id: 'shipTier' });
  sel.append(el('option', { value: '' }, unknown ? '― 送料を選んでください ―' : '―'));
  for (const [jpy, label] of SHIP_TIERS) sel.append(el('option', { value: String(jpy) }, label));
  sel.value = sh.jpy ? String(sh.jpy) : '';
  sel.addEventListener('change', () => changeShipping(Number(sel.value) || null));
  const head = unknown
    ? el('p', { className: 'shipmsg' }, '⚠ 価格を判定できませんでした（商品の種類から送料を決められませんでした）。下で送料を選ぶと、価格が入ります。')
    : el('p', { className: 'small' }, `送料：${sh.jpy}円（${sh.by === 'ai' ? 'AI が商品から判断' : '商品名・カテゴリから判断'}）。違っていれば選び直してください。`);
  box.replaceChildren(head, sel);
}
async function changeShipping(jpy) {
  if (!listing) return;
  try {
    const price = PF.recalcPrice(listing.priceCalc, jpy);
    listing.shipping = { ...listing.shipping, jpy, by: 'manual' };
    listing.priceJpy = price;
    listing.priceError = null;
    if ($('l-priceJpy')) $('l-priceJpy').value = price;
    renderShipping(listing);
    $('issues').replaceChildren(...PF.noticeItems(listing).map((n) => el('li', { className: 'lv-' + n.level }, n.text)));
    await saveState();
    setStatus(`✓ 送料を${jpy}円にして、価格を ${yen(price)} にしました`, 'done');
  } catch (e) {
    listing.shipping = { ...listing.shipping, jpy: null };
    listing.priceJpy = null;
    if ($('l-priceJpy')) $('l-priceJpy').value = '';
    renderShipping(listing);
    await saveState();
    setStatus('価格を判定できませんでした：' + e.message, 'error');
  }
}

/** 配送方法：設定で登録した名前から選ぶ。最後に選んだものを、変えるまで次の商品にも引き継ぐ */
function shippingControl(id, serverValue) {
  const list = (settings && settings.shippingMethods) || [];
  if (!list.length) {
    const input = el('input', { id, type: 'text' });
    input.value = serverValue;
    const hint = el('p', { className: 'ship-hint' }, '設定画面で BUYMA の配送方法を登録すると、ここで選べて、次の商品にも引き継げます。');
    return [input, hint];
  }
  const select = el('select', { id });
  select.append(el('option', { value: '' }, '（選んでください）'), ...list.map((name) => el('option', { value: name }, name)));
  select.value = PF.pickShipping(list, settings.lastShipping, serverValue);
  select.addEventListener('change', async () => {
    settings = await api.saveSettings({ lastShipping: select.value });
    saveState();
    setStatus(select.value ? `配送方法「${select.value}」を次の商品にも使います` : '配送方法を未選択にしました');
  });
  return [select];
}

function readListingFields() {
  const out = {};
  for (const f of FIELDS) {
    const input = $('l-' + f.key);
    if (input) out[f.key] = input.value;
  }
  return out;
}

function listingEdits() {
  const v = readListingFields();
  const price = Number(v.priceJpy);
  return {
    title: (v.title || '').trim(),
    description: v.description || '',
    priceJpy: Number.isFinite(price) && price > 0 ? Math.round(price) : undefined,
  };
}

// ---- 読み取り（どのサイトでも） ----
// ページの中で動く関数（chrome.scripting で差し込む。外の変数は使えない）
function readActivePage() {
  const host = location.hostname;
  const isTaobao = /(^|\.)(taobao\.com|tmall\.com|tmall\.hk)$/.test(host);
  return {
    url: location.href,
    siteProduct: isTaobao ? globalThis.BuymaExtractor.extractProduct(document, location.href) : null,
    page: globalThis.BuymaPageReader.readPage(document, location.href),
  };
}

/**
 * タオバオ・天猫：商品説明の画像は、下までスクロールしないと読み込まれないことがあるので、
 * 人が読むくらいの速さで（なめらかに、間隔も少しずつ変えて）下まで送り、最後に元の位置へ戻す。
 * 長くても約15秒で止める。ページの中身は変えず、画像の読み込みはページ自身に任せる。
 */
async function scrollToLoadImages() {
  const host = location.hostname;
  if (!/(^|\.)(taobao\.com|tmall\.com|tmall\.hk)$/.test(host)) return;
  const start = window.scrollY;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = Date.now() + 15000;
  while (Date.now() < until) {
    const step = Math.round(window.innerHeight * (0.55 + Math.random() * 0.25));
    window.scrollBy({ top: step, behavior: 'smooth' });
    await wait(600 + Math.random() * 500);
    if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 5) break;
  }
  await wait(800);
  window.scrollTo({ top: start, behavior: 'smooth' });
}

/**
 * 画面の右側（サイドパネル）で開いているので、タブを切り替えると「このページを読む許可」が自動では付かない。
 * ボタンを押したときに、そのサイトごとに一度だけ聞く（一度許可すれば、次からは聞かない）。
 */
async function ensureSiteAccess(t) {
  try {
    const u = new URL(t && t.url);
    if (u.protocol !== 'https:') return true;
    return await chrome.permissions.request({ origins: [u.origin + '/*'] });
  } catch (e) {
    return true; // 聞けなかったときは、そのまま読んでみる
  }
}

async function extract() {
  if (!requireActive()) return;
  if (!(await ensureSiteAccess(tab))) return setStatus('このサイトを読む許可がないため、読み取れませんでした', 'error');
  begin($('extract'), '読み取り中…（このまま待ってください）', '読み取りを始めました（全部で20秒〜1分ほど）');
  let ok = false;
  let doneText = '';
  try {
    let read;
    try {
      if (settings.autoScroll) {
        setStatus('【1/4】商品説明の画像も読み込むため、ページをゆっくり下まで送っています…（10秒ほど）');
        await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: scrollToLoadImages });
      }
      setStatus('【2/4】商品の情報を読み取っています…');
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['src/extractor.js', 'src/page-reader.js'] });
      [{ result: read }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: readActivePage });
    } catch (e) {
      throw new Error('このページでは読み取れませんでした。通販サイトの商品ページを開いてから、もう一度押してください。');
    }
    let chosen;
    if (read.siteProduct && read.siteProduct.complete) {
      chosen = read.siteProduct; // タオバオ・天猫で全部取れた：AI を使わない
    } else {
      setStatus('ページから商品情報を探しています…（10〜20秒ほど）');
      const { product: fromAi } = await api.extract(read.page);
      chosen = PF.chooseProduct(read.siteProduct, fromAi);
    }
    if (!chosen) throw new Error('商品情報が見つかりませんでした。「スクショで補う」を試してください');
    if (!chosen.url) chosen.url = read.url;
    product = PF.ensureItemId(chosen, BuymaPageReader.shortHash);
    listing = null;
    $('listing').hidden = true;
    renderForm(product);
    setStatus('【3/4】BUYMA に入れる画像を作っています…');
    await saveState();
    await autoPrepareImages();
    ok = true;
    doneText = product.complete
      ? '✓ 読み取りが終わりました。中国語のままで大丈夫です。下の「この内容で出品データを作る」を押すと、日本語の出品データができます'
      : '✓ 読み取りが終わりました（一部の情報が取れませんでした）。直すか「スクショで補う」を使ってから、出品データを作ってください';
    loadAccount();
  } catch (e) {
    doneText = e.message;
  } finally {
    finish($('extract'), ok, doneText || '読み取れませんでした。ページを再読み込みしてから、もう一度押してください');
  }
}

async function fillFromScreenshot() {
  if (!requireActive()) return;
  // スクリーンショットには「すべてのサイト」の許可が要る（サイドパネルから撮るため）
  try {
    if (!(await chrome.permissions.request({ origins: ['<all_urls>'] }))) return setStatus('スクリーンショットの許可がないため、撮れませんでした', 'error');
  } catch (e) {}
  setStatus('スクリーンショットを読み取り中…（10〜30秒ほど）');
  $('vision').disabled = true;
  try {
    const current = PF.productFromForm(readForm(), product);
    const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: 80 });
    const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
    const { product: v } = await api.vision(base64, 'image/jpeg', tab.url);
    // 足りない項目だけ補う。画像は読み取ったものを使う
    if (!current.title && v.title) current.title = v.title;
    if (!current.price && v.price) current.price = v.price;
    if (!current.skus.length && v.skus && v.skus.length) current.skus = v.skus;
    if (!current.specs.length && v.specs && v.specs.length) current.specs = v.specs;
    current.complete = !!(current.title && current.price && current.images.length);
    product = current;
    renderForm(product);
    await saveState();
    setStatus('スクリーンショットから補いました。内容を確認してください');
    loadAccount();
  } catch (e) {
    setStatus(e.message || 'スクリーンショットを読み取れませんでした');
  } finally {
    $('vision').disabled = false;
  }
}

async function generate() {
  if (!requireActive()) return;
  product = PF.ensureItemId(PF.productFromForm(readForm(), product), BuymaPageReader.shortHash);
  if (!product.title) return setStatus('商品名を入れてください');
  begin($('generate'), '作っています…（10〜30秒）', '出品データを作っています…（10〜30秒ほど。このまま待ってください）');
  let ok = false;
  let doneText = '';
  try {
    // 画面に今入っている式を使い、次の商品のために覚えておく（書き換えてすぐ押しても、新しい式で計算する）
    const exprNow = $('priceExpr').value.trim();
    if ($('pmAdd').checked) {
      if (exprNow && !EXPR_CHARS.test(exprNow)) throw new Error('計算式に使えない文字があります。数字・x・＋−×÷・かっこで書いてください（例：×1.3+2000）');
      if (exprNow !== settings.priceExpr || settings.priceMode !== 'add') settings = await api.saveSettings({ priceMode: 'add', priceExpr: exprNow || settings.priceExpr });
    }
    const useExpr = settings.priceMode === 'add' && settings.priceExpr;
    const res = await api.generate(product, $('template').value, $('instruction').value.trim(), useExpr ? settings.priceExpr : undefined);
    listing = res.listing;
    renderListing(listing);
    await saveState();
    // BUYMA に入れる画像を、ここで先に作っておく（「BUYMAに反映」を一瞬で終わらせるため）
    try {
      setStatus('BUYMA に入れる画像を準備しています…（あとで BUYMA にすぐ入れられるように）');
      await prepareImagesForBuyma(product);
    } catch (e) {}
    if (listing.priceError || !listing.priceJpy) {
      // 価格だけ決まらなかった：赤で知らせる（出品データそのものはできている）
      doneText = '⚠ 出品データはできましたが、価格を判定できませんでした。下の赤い枠で送料を選ぶか、価格を手で入れてください';
    } else {
      ok = true;
      doneText = '✓ 出品データができました。次は BUYMA の出品画面で「BUYMAに反映」、またはメルカリの出品画面で「メルカリに反映」を押してください';
    }
  } catch (e) {
    doneText = e.message;
  } finally {
    finish($('generate'), ok, doneText);
    loadAccount();
  }
}

async function patchListing(extra, doneText) {
  if (!listing) return;
  try {
    const edits = listingEdits();
    await api.updateListing(listing.id, Object.assign(edits, extra || {}));
    Object.assign(listing, readListingFields(), { priceJpy: edits.priceJpy ?? listing.priceJpy });
    await saveState();
    setStatus(doneText);
  } catch (e) {
    setStatus(e.message);
  }
}

// ---- 画像ZIP（どのサイトでも） ----
const FIXED_IMAGE_HOSTS = /(^|\.)(alicdn\.com|taobaocdn\.com|tbcdn\.cn)$/;

function downloadZip() {
  if (!requireActive()) return;
  const current = product ? PF.productFromForm(readForm(), product) : null;
  if (!current || !current.images.length) return setStatus('画像がありません');
  // 画像の置き場所はサイトごとに違うので、そのつど許可をもらう（ボタンを押した直後に聞く必要がある）
  const origins = Array.from(
    new Set(
      current.images
        .map((u) => {
          try {
            return new URL(u);
          } catch (e) {
            return null;
          }
        })
        .filter((u) => u && !FIXED_IMAGE_HOSTS.test(u.hostname))
        .map((u) => u.origin + '/*')
    )
  );
  const ask = origins.length ? chrome.permissions.request({ origins }) : Promise.resolve(true);
  ask
    .then((granted) => {
      if (!granted) {
        setStatus('画像を取るための許可がなかったので、ZIPを作れませんでした。もう一度押して「許可」を選んでください。');
        return;
      }
      return buildZip(current);
    })
    .catch((e) => setStatus('ZIPを作れませんでした：' + e.message));
}

async function buildZip(current) {
  const s = await api.getSettings();
  const itemId = PF.ensureItemId(current, BuymaPageReader.shortHash).itemId;
  $('zip').disabled = true;
  try {
    const { files, failed } = await buildChosenImages({ ...current, itemId }, s, (i, n) => setStatus(`画像を準備中… ${i}/${n}（このまま開いておいてください）`));
    const ok = files.length;
    const zip = BuymaZip.makeZip(files);
    if (!ok) return setStatus('画像を1枚も取れませんでした');
    const url = URL.createObjectURL(new Blob([zip], { type: 'application/zip' }));
    await chrome.downloads.download({ url, filename: `taobao_${itemId}_images.zip` });
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    setStatus(`${ok}枚をZIPにしました` + (failed.length ? `（${failed.join('・')}枚目は取れませんでした）` : ''));
  } finally {
    $('zip').disabled = false;
  }
}

// ---- BUYMA に反映 ----
// ページの中で動く関数（外の変数は使えない）
function fillActiveBuymaPage(values) {
  return globalThis.RakuBuymaFill.fillBuymaAll(document, values);
}
function readActiveBuymaShipping() {
  return globalThis.RakuBuymaFill.readShippingOptions(document);
}
function showActiveReport(r) {
  const F = globalThis.RakuBuymaFill;
  const lines = [];
  lines.push('✓ ラク出品：入力が終わりました');
  if (r.filled.length) lines.push(r.filled.join('・') + ' を入れました。');
  if (r.skipped.length) lines.push('すでに入っていたので、そのままにした欄：' + r.skipped.join('・'));
  if (r.missing.length) lines.push('見つからなかった欄：' + r.missing.join('・') + '（ご自身で入れてください）');
  lines.push(...r.notes);
  lines.push('内容を確かめてから「入力内容を確認する」を押してください。');
  F.showBanner(document, lines, !r.filled.length);
}
function readActiveCategoryLevel(i, reopen) {
  return globalThis.RakuBuymaFill.categoryLevel(document, i, reopen);
}
function pickActiveCategory(i, index, force) {
  const F = globalThis.RakuBuymaFill;
  return F.categoryPick(document, i, index, force).then((name) => ({ name, info: F.categoryPickInfo() }));
}

/**
 * カテゴリを1段ずつ選ぶ。名前がはっきり合えばそのまま、合わなければ BUYMA の実際の候補を AI に見せて選んでもらう。
 * @returns {{chosen: string[], note: string}}
 */
async function chooseCategory(wanted, title) {
  const segs = PF.categorySegments(wanted);
  const chosen = [];
  const ver = chrome.runtime.getManifest().version;
  const isRecent = (o) => /（.+>.+）$/.test(o);
  const isHead = (o) => o.startsWith('—');
  const recentPath = (o) => {
    const m = o.match(/^(.*)（(.+)）$/);
    return m ? PF.categorySegments(m[2] + ' > ' + m[1]) : [];
  };
  const same = (a, b) => String(a || '').normalize('NFKC').replace(/\s+/g, '') === String(b || '').normalize('NFKC').replace(/\s+/g, '');

  let lv0 = await runInBuyma(readActiveCategoryLevel, [0, false]);
  if (!lv0 || !lv0.exists) return { chosen, note: '' };
  if (lv0.selected) return { chosen: [], note: 'カテゴリはすでに選ばれていたので、そのままにしました。', skipped: true };

  // 最初は「最近出品したカテゴリ」しか出ない作り：まず近いものを1つ選んで、3段の選択欄に切り替える
  const full0 = lv0.options.filter((o) => !isHead(o) && !isRecent(o));
  if (!full0.length) {
    const recents = lv0.options.filter(isRecent);
    if (!recents.length) return { chosen, note: `カテゴリの候補が出ませんでした。ご自身で選んでください。（版 ${ver}）` };
    const exact = recents.find((o) => recentPath(o).join('>') === segs.join('>'));
    const starter = exact || recents.find((o) => segs[0] && same(recentPath(o)[0], segs[0])) || recents[0];
    setStatus('【1/3】カテゴリの選択欄を準備しています…');
    let p = (await runInBuyma(pickActiveCategory, [0, starter, false])) || {};
    if (!p.name) p = (await pickCategoryViaPage(0, starter)) || p;
    if (!p.name) return { chosen, note: `カテゴリを選べませんでした。ご自身で選んでください。（くわしく：${p.info || '理由不明'}・版 ${ver}）` };
  }

  // 1段目から順に、正しいカテゴリに選び直す（選択欄の候補は全部のカテゴリ）
  for (let i = 0; i < 4; i++) {
    const lv = await runInBuyma(readActiveCategoryLevel, [i, true]);
    if (!lv || !lv.exists) break;
    const opts = lv.options.filter((o) => !isHead(o) && !isRecent(o));
    if (!opts.length) {
      if (lv.selected) chosen.push(lv.selected);
      continue;
    }
    let index = segs[i] ? PF.localCategoryPick(opts, segs[i]) : -1;
    if (index < 0) {
      setStatus(`【1/3】カテゴリの${i + 1}段目を選んでいます…`);
      try {
        index = (await api.pickCategory({ title: title || '', wanted: wanted || title || '（不明）', chosen, options: opts.slice(0, 300) })).index;
      } catch (e) {
        index = -1;
      }
    }
    if (index < 0) {
      if (lv.selected) {
        // 合う候補がはっきりしないときは、今選ばれているものを残す
        chosen.push(lv.selected);
        continue;
      }
      return { chosen, note: `カテゴリの${i + 1}段目は、合う候補がはっきりしなかったので選んでいません。ご自身で選んでください。` };
    }
    const target = opts[index];
    if (lv.selected && same(lv.selected, target)) {
      chosen.push(lv.selected);
      continue;
    }
    let picked = (await runInBuyma(pickActiveCategory, [i, target, true])) || {};
    if (!picked.name) picked = (await pickCategoryViaPage(i, target)) || picked;
    if (!picked.name) return { chosen, note: `カテゴリの${i + 1}段目を選べませんでした。ご自身で選んでください。（くわしく：${picked.info || '理由不明'}・版 ${ver}）` };
    chosen.push(picked.name);
  }
  return { chosen, note: '' };
}

/** ページそのものの中（MAIN）で、カテゴリを選ぶ部品を動かし、結果（<html> の data-raku-cat）を待って受け取る */
async function pickCategoryViaPage(i, want) {
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, world: 'MAIN', files: ['src/page-pick.js'] });
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, world: 'MAIN', func: (a, b) => window.__rakuPickCategory(a, b), args: [i, want] });
  } catch (e) {
    return { name: '', info: 'ページの中で動かせませんでした：' + String(e && e.message).slice(0, 80) };
  }
  for (let n = 0; n < 40; n++) {
    await new Promise((r) => setTimeout(r, 250));
    const [res] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => document.documentElement.getAttribute('data-raku-cat') });
    if (res && res.result) {
      try {
        return JSON.parse(res.result);
      } catch (e) {
        break;
      }
    }
  }
  return { name: '', info: 'ページの中の部品から返事がありませんでした' };
}

/** 使う画像の目印（どの画像を・どの範囲で・日本語に書き換えるか）。変わったら作り直す */
function imageKey(p) {
  const plan = Array.isArray(p.imagePlan) ? p.imagePlan.filter((x) => x.keep).slice(0, BUYMA_IMAGE_MAX) : [];
  return JSON.stringify({ id: p.itemId, plan: plan.map((x) => [x.parts, x.crop, x.translate !== false && x.texts ? x.texts.length : 0]), w: settings.watermarkEnabled ? settings.watermarkText : '' });
}
/** 出品データを作ったときに、BUYMA に入れる画像を先に作って保存しておく */
async function prepareImagesForBuyma(p0) {
  const p = PF.ensureItemId(p0, BuymaPageReader.shortHash);
  if (!p.images || !p.images.length) return;
  // 画像の場所への許可がまだないサイトは、BUYMA に入れるとき（許可を聞いたあと）に作る
  const origins = imageOrigins(p.images);
  if (origins.length && !(await chrome.permissions.contains({ origins }))) return;
  const s = await api.getSettings();
  const { files } = await buildChosenImages(p, s, (i, n) => setStatus(`BUYMA に入れる画像を準備しています… ${i}/${n}`));
  const images = files.map((f) => ({ name: f.name, type: 'image/jpeg', base64: BuymaImages.bytesToBase64(f.data) }));
  await chrome.storage.local.set({ readyImages: { key: imageKey(p), images, savedAt: Date.now() } });
}
/** 先に作っておいた画像が、今の出品データと同じものなら返す */
async function readyImagesFor(p) {
  try {
    const { readyImages } = await chrome.storage.local.get('readyImages');
    return readyImages && readyImages.key === imageKey(p) ? readyImages.images : null;
  } catch (e) {
    return null;
  }
}


function markActiveCategory() {
  return globalThis.RakuBuymaFill.markCategory(document);
}

async function runInBuyma(func, args) {
  await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['src/buyma-fill.js'] });
  const [res] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func, args: args || [] });
  return res && res.result;
}

/** 画像の置き場所への許可（ボタンを押した直後に聞く必要がある） */
function askImageAccess(urls) {
  const origins = Array.from(
    new Set(
      (urls || [])
        .map((u) => {
          try {
            return new URL(u);
          } catch (e) {
            return null;
          }
        })
        .filter((u) => u && !FIXED_IMAGE_HOSTS.test(u.hostname))
        .map((u) => u.origin + '/*')
    )
  );
  return origins.length ? chrome.permissions.request({ origins }) : Promise.resolve(true);
}

/** BUYMA の画面で使う配送方法の選択。一覧が空なら、この画面から自動で取り込む */
async function setupBuymaShipping() {
  // BUYMA の出品画面の配送方法を毎回読み直して、拡張機能の一覧をそれに合わせる（BUYMA 側で変えた・消したものも反映）
  try {
    const found = await runInBuyma(readActiveBuymaShipping);
    if (found && found.length) {
      const patch = { shippingMethods: found };
      // はじめの一回だけ：ゆうパックは使わないので、一覧に出さない（×で消したのと同じ。「元に戻す」で戻せる）
      if (!settings.shippingHideInit) {
        patch.shippingHidden = found.filter((n) => /ゆうパック/.test(n));
        patch.shippingHideInit = true;
      }
      settings = await api.saveSettings(patch);
    }
  } catch (e) {}
  renderShippingList();
}

/** 配送方法の一覧：いくつでも選べる。選んだものは覚えて、次の商品からも使う。×で一覧から消せる */
function renderShippingList() {
  const box = $('buymaShipping');
  const list = settings.shippingMethods.filter((n) => !settings.shippingHidden.includes(n));
  const hiddenHere = settings.shippingMethods.filter((n) => settings.shippingHidden.includes(n));
  const rows = list.map((n) => {
    const cb = el('input', { type: 'checkbox', checked: settings.shippingChosen.includes(n) });
    cb.dataset.name = n;
    cb.addEventListener('change', async () => {
      // 押した1つだけを、保存してある選択に足す／外す（画面の描き直しと重なっても、ほかの選択が消えないように）
      const fresh = await api.getSettings();
      const chosen = fresh.shippingChosen.filter((x) => x !== n);
      if (cb.checked) chosen.push(n);
      settings = await api.saveSettings({ shippingChosen: chosen, lastShipping: chosen[0] || '' });
      for (const c of box.querySelectorAll('input[type=checkbox]')) c.checked = settings.shippingChosen.includes(c.dataset.name);
      setStatus(chosen.length ? `配送方法を${chosen.length}件覚えました。次の商品からも自動で使います` : '配送方法を未選択にしました');
    });
    const del = el('button', { type: 'button', className: 'shipdel', title: 'この配送方法を一覧から消す' }, '×');
    del.addEventListener('click', async () => {
      settings = await api.saveSettings({
        shippingHidden: settings.shippingHidden.concat([n]),
        shippingChosen: settings.shippingChosen.filter((x) => x !== n),
      });
      renderShippingList();
      setStatus(`「${n}」を一覧から消しました`);
    });
    const lab = el('label', { className: 'small shipopt' });
    lab.append(cb, document.createTextNode(' ' + n));
    const row = el('div', { className: 'shiprow' });
    row.append(lab, del);
    return row;
  });
  if (!rows.length) rows.push(el('p', { className: 'small muted' }, '（この画面に配送方法の一覧がありません）'));
  if (hiddenHere.length) {
    const back = el('a', { href: '#', className: 'small' }, `消した配送方法を元に戻す（${hiddenHere.length}件）`);
    back.addEventListener('click', async (e) => {
      e.preventDefault();
      settings = await api.saveSettings({ shippingHidden: [] });
      renderShippingList();
    });
    rows.push(back);
  }
  box.replaceChildren(...rows);
}

async function showBuymaBox() {
  const { lastForBuyma } = await chrome.storage.local.get('lastForBuyma');
  $('buymaBox').hidden = false;
  $('extract').hidden = true;
  await setupBuymaShipping();
  if (!lastForBuyma || !lastForBuyma.listing) {
    $('buymaTarget').textContent = 'まだ出品データがありません。先に仕入れ先の商品ページで「この商品の情報を取る」→「この内容で出品データを作る」をしてください。';
    $('buymaTarget').className = 'small notready';
    $('fillBuyma').disabled = true;
    return;
  }
  $('buymaTarget').textContent = `✓ 準備OK：「${lastForBuyma.listing.title || '（商品名なし）'}」をこの画面に入れられます`;
  $('buymaTarget').className = 'small ready';
  await refreshCategoryGuide();
}

/** カテゴリの欄を目立たせ、拡張機能の画面に「①カテゴリを選ぶ→②反映」の案内を出す */
async function refreshCategoryGuide() {
  let chosen = [];
  try {
    chosen = (await runInBuyma(markActiveCategory)) || [];
  } catch (e) {}
  if (chosen.length) {
    settings = await api.saveSettings({ lastCategory: chosen.join(' > ') });
  }
  $('buymaCategory').value = settings.lastCategory || '';
  $('buymaSteps').innerHTML = '';
  $('buymaSteps').append(
    el('div', { className: 'step ' + (chosen.length ? 'ok' : 'todo') }, chosen.length ? `✓ BUYMA のカテゴリ：${chosen.join(' > ')}` : settings.lastCategory ? `「BUYMAに反映」で、上のカテゴリを BUYMA に選びます` : '上の欄にカテゴリを入れてから「BUYMAに反映」を押してください'),
  );
}

async function fillBuyma() {
  if (!requireActive()) return;
  if (!(await ensureSiteAccess(tab))) return setStatus('BUYMA の画面に入れる許可がないため、入れられませんでした', 'error');
  const withImages = $('fillImages').checked;
  // 許可の確認はボタンを押した直後にする必要があるので、先に出品データを読んでから聞く
  chrome.storage.local.get('lastForBuyma').then(({ lastForBuyma }) => {
    if (!lastForBuyma) return setStatus('まだ出品データがありません');
    const urls = (lastForBuyma.product && lastForBuyma.product.images) || [];
    const ask = withImages && urls.length ? askImageAccess(urls) : Promise.resolve(true);
    ask.then((granted) => doFillBuyma(lastForBuyma, withImages && granted, withImages && !granted));
  });
}

async function doFillBuyma(lastForBuyma, withImages, imagesDenied) {
  const values = PF.buymaValues(lastForBuyma.listing, lastForBuyma.product);
  // 配送方法：この画面で選んだもの（＝最後に選んだもの）を使う
  values.shippingList = settings.shippingChosen.length ? settings.shippingChosen : [];
  values.shipping = settings.shippingChosen[0] || values.shipping || settings.lastShipping || '';
  values.noBrandIfUnknown = settings.noBrandIfUnknown;
  values.categoryByPopup = true;
  begin($('fillBuyma'), 'BUYMA に入力中…', '【1/2】準備しています…');
  let ok = false;
  let doneText = '';
  try {
    // カテゴリは手で選ぶ（BUYMA のカテゴリの欄は自動では選べないため）。選ばれているかだけ確かめる
    let chosenCat = (await runInBuyma(markActiveCategory)) || [];
    const wantCat = ($('buymaCategory').value || settings.lastCategory || '').trim();
    if (wantCat && wantCat !== settings.lastCategory) settings = await api.saveSettings({ lastCategory: wantCat });
    let cat;
    if (chosenCat.length) cat = { chosen: chosenCat, skipped: true, note: '' };
    else if (wantCat) {
      // 拡張機能に入れてあるカテゴリを、BUYMA の欄に選ぶ
      setStatus(`【1/2】カテゴリ「${wantCat}」を選んでいます…`);
      cat = await chooseCategory(wantCat, values.title);
      chosenCat = (await runInBuyma(markActiveCategory)) || [];
      if (chosenCat.length) cat = { chosen: chosenCat, note: '' };
      else cat.note = (cat.note || 'カテゴリを選べませんでした。') + ' 赤い枠のところで手で選ぶと、サイズは自動で入ります。';
    } else cat = { chosen: [], note: 'カテゴリが決まっていません。拡張機能の「カテゴリ」の欄に入れるか、赤い枠のところで選んでください（選ぶとサイズは自動で入ります）。' };
    if (withImages) {
      // 画像は「出品データを作る」ときに作っておいたものを使う（あれば一瞬）
      const p = PF.ensureItemId(lastForBuyma.product, BuymaPageReader.shortHash);
      const ready = await readyImagesFor(p);
      if (ready) values.images = ready;
      else {
        const s = await api.getSettings();
        const { files } = await buildChosenImages(p, s, (i, n) => setStatus(`【1/2】画像を準備しています… ${i}/${n}（このまま開いておいてください）`));
        values.images = files.map((f) => ({ name: f.name, type: 'image/jpeg', base64: BuymaImages.bytesToBase64(f.data) }));
      }
    }
    setStatus('【2/2】BUYMA の画面に入れています…');
    const r = await runInBuyma(fillActiveBuymaPage, [values]);
    if (!r) throw new Error('結果が返ってきませんでした');
    if (cat.chosen.length && !cat.skipped) r.filled.unshift('カテゴリ（' + cat.chosen.join(' > ') + '）');
    if (cat.skipped) r.skipped.unshift('カテゴリ');
    if (cat.note) r.notes.unshift(cat.note);
    await runInBuyma(showActiveReport, [r]);
    await refreshCategoryGuide();
    const parts = [];
    if (r.filled.length) parts.push(`${r.filled.join('・')} を入れました`);
    if (r.skipped.length) parts.push(`${r.skipped.join('・')} はすでに入っていたので、そのままにしました`);
    if (r.missing.length) parts.push(`${r.missing.join('・')} は見つかりませんでした`);
    if (imagesDenied) parts.push('画像は、許可がなかったので入れていません');
    // 価格が決まっていないときは、赤で知らせる（価格の欄は空のまま）
    ok = !!values.price;
    doneText =
      (ok ? '✓ BUYMA への入力が終わりました。' : '⚠ 価格を判定できなかったので、価格は入れていません（拡張機能で送料を選ぶか、BUYMA で手で入れてください）。ほかの入力は終わりました。') +
      (parts.join('。') || '入れる項目がありませんでした') +
      '。BUYMA の画面で内容を確かめて（自分で選ぶ欄は右上のお知らせに出ています）、「入力内容を確認する」を押してください';
  } catch (e) {
    doneText = 'BUYMA の画面に入れられませんでした。ページを再読み込みしてから、もう一度お試しください。';
  } finally {
    finish($('fillBuyma'), ok, doneText);
  }
}

/** BUYMA の出品画面の、登録済みの配送方法を、名前そのままで設定に取り込む */
async function importShipping() {
  if (!(await ensureSiteAccess(tab))) return setStatus('BUYMA の画面を読む許可がないため、取り込めませんでした', 'error');
  try {
    const found = await runInBuyma(readActiveBuymaShipping);
    if (!found || !found.length) return setStatus('この画面に配送方法の一覧が見つかりませんでした（出品画面で押してください）');
    settings = await api.saveSettings({ shippingMethods: found });
    renderShippingList();
    setStatus(`配送方法を${found.length}件取り込みました（BUYMA の画面と同じ一覧にしました）`);
  } catch (e) {
    setStatus('配送方法を取り込めませんでした。ページを再読み込みしてから、もう一度お試しください。');
  }
}

/** 色・サイズ欄の作りを調べて、ファイルに保存する（色・サイズの自動入力を作るための下調べ） */
function inspectActiveVariation() {
  return globalThis.RakuBuymaFill.inspectVariation(document);
}
async function saveVariationInfo() {
  if (!(await ensureSiteAccess(tab))) return setStatus('BUYMA の画面を読む許可がないため、調べられませんでした', 'error');
  $('inspectVariation').disabled = true;
  try {
    setStatus('色・サイズ欄を調べています…（画面のタブが切り替わりますが、何も変えません）');
    const info = await runInBuyma(inspectActiveVariation);
    if (!info || !info.found) return setStatus('この画面に「色・サイズ」欄が見つかりませんでした（出品画面で押してください）');
    const blob = new Blob([JSON.stringify(info, null, 1)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    await chrome.downloads.download({ url, filename: 'buyma-color-size.json' });
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    setStatus('保存しました。「ダウンロード」フォルダの buyma-color-size.json をチャットに送ってください');
  } catch (e) {
    setStatus('調べられませんでした。ページを再読み込みしてから、もう一度お試しください。');
  } finally {
    $('inspectVariation').disabled = false;
  }
}

// ---- メルカリに反映（仕入れて手元にある商品を、サイズ・カラーごとに1件ずつ） ----
const PREFECTURES = ['北海道', '青森県', '岩手県', '宮城県', '秋田県', '山形県', '福島県', '茨城県', '栃木県', '群馬県', '埼玉県', '千葉県', '東京都', '神奈川県', '新潟県', '富山県', '石川県', '福井県', '山梨県', '長野県', '岐阜県', '静岡県', '愛知県', '三重県', '滋賀県', '京都府', '大阪府', '兵庫県', '奈良県', '和歌山県', '鳥取県', '島根県', '岡山県', '広島県', '山口県', '徳島県', '香川県', '愛媛県', '高知県', '福岡県', '佐賀県', '長崎県', '熊本県', '大分県', '宮崎県', '鹿児島県', '沖縄県'];

function fillActiveMercariPage(values) {
  return globalThis.RakuMercariFill.fillMercariAll(document, values);
}
function inspectActiveMercari() {
  return globalThis.RakuMercariFill.inspectMercari(document);
}
async function runInMercari(func, args) {
  await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['src/mercari-fill.js'] });
  const [res] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func, args: args || [] });
  return res && res.result;
}

/** 反映が終わったサイズ・カラー（商品ごと） */
function mercariDoneKey(last) {
  return (last && last.listing && (last.listing.id || last.listing.title)) || '';
}
function mercariDoneList(last) {
  return (settings.mercariDone && settings.mercariDone[mercariDoneKey(last)]) || [];
}

async function showMercariBox() {
  const { lastForBuyma } = await chrome.storage.local.get('lastForBuyma');
  $('mercariBox').hidden = false;
  $('extract').hidden = true;
  $('mercariFrom').replaceChildren(el('option', { value: '' }, '発送元の地域（選ぶ）'), ...PREFECTURES.map((x) => el('option', { value: x }, x)));
  $('mercariFrom').value = settings.mercariFrom || '';
  $('mercariDays').value = settings.mercariDays || '2~3日で発送';
  $('mercariFooter').value = settings.mercariFooter || '';
  $('mercariLabel').checked = settings.mercariLabel !== false;
  const l = lastForBuyma && lastForBuyma.listing;
  if (!l) {
    $('mercariTarget').textContent = 'まだ出品データがありません。先に仕入れ先の商品ページで「この商品の情報を取る」→「この内容で出品データを作る」をしてください。';
    $('mercariTarget').className = 'small notready';
    $('fillMercari').disabled = true;
    $('mercariVariants').replaceChildren();
    return;
  }
  if (!l.mercari) {
    $('mercariTarget').textContent = 'この出品データにはメルカリ用の内容がありません。仕入れ先の商品ページで、もう一度「この内容で出品データを作る」を押してください。';
    $('mercariTarget').className = 'small notready';
    $('fillMercari').disabled = true;
    return;
  }
  $('fillMercari').disabled = false;
  $('mercariTarget').textContent = `✓ 準備OK：「${l.mercari.title || l.title}」をこの画面に入れられます`;
  $('mercariTarget').className = 'small ready';
  renderMercariVariants(lastForBuyma);
  const m = l.mercari;
  $('mercariGuide').textContent = [
    m.priceJpy ? `販売価格：${yen(m.priceJpy)}（手数料10%・送料${yen(m.shippingJpy)}込みで計算）` : `販売価格：${m.priceError || '決められませんでした。ご自身で入れてください'}`,
    m.priceWarning || '',
    m.category ? `カテゴリの候補：${m.category}` : '',
    m.shippingMethod ? `配送の方法の目安：${m.shippingMethod}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

function renderMercariVariants(last) {
  const vs = PF.mercariVariants(last.listing);
  const done = mercariDoneList(last);
  const firstTodo = vs.findIndex((v) => !done.includes(v.key));
  const rows = vs.map((v, i) => {
    const r = el('input', { type: 'radio', name: 'mercariVariant', value: String(i), checked: i === (firstTodo < 0 ? 0 : firstTodo) });
    const lab = el('label', { className: 'small shipopt' });
    lab.append(r, document.createTextNode(' ' + (v.key || 'この商品（サイズ・カラーなし）') + (done.includes(v.key) ? '　✓ 反映済み' : '')));
    const row = el('div', { className: 'shiprow' });
    row.append(lab);
    return row;
  });
  if (vs.length > 1) {
    const reset = el('a', { href: '#', className: 'small' }, '✓ を消す（はじめから出品し直す）');
    reset.addEventListener('click', async (e) => {
      e.preventDefault();
      const all = { ...(settings.mercariDone || {}) };
      delete all[mercariDoneKey(last)];
      settings = await api.saveSettings({ mercariDone: all });
      renderMercariVariants(last);
    });
    rows.push(reset);
  }
  $('mercariVariants').replaceChildren(...rows);
}

async function saveMercariOptions() {
  settings = await api.saveSettings({
    mercariFrom: $('mercariFrom').value,
    mercariDays: $('mercariDays').value,
    mercariFooter: $('mercariFooter').value,
    mercariLabel: $('mercariLabel').checked,
  });
}

async function fillMercari() {
  if (!requireActive()) return;
  if (!(await ensureSiteAccess(tab))) return setStatus('メルカリの画面に入れる許可がないため、入れられませんでした', 'error');
  const withImages = $('mercariImages').checked;
  // 許可の確認はボタンを押した直後にする必要があるので、先に出品データを読んでから聞く
  chrome.storage.local.get('lastForBuyma').then(({ lastForBuyma }) => {
    if (!lastForBuyma || !lastForBuyma.listing) return setStatus('まだ出品データがありません');
    const urls = (lastForBuyma.product && lastForBuyma.product.images) || [];
    const ask = withImages && urls.length ? askImageAccess(urls) : Promise.resolve(true);
    ask.then((granted) => doFillMercari(lastForBuyma, withImages && granted, withImages && !granted));
  });
}

async function doFillMercari(last, withImages, imagesDenied) {
  await saveMercariOptions();
  const vs = PF.mercariVariants(last.listing);
  const picked = document.querySelector('input[name=mercariVariant]:checked');
  const variant = vs.length > 1 || (vs[0] && vs[0].key) ? vs[Number(picked ? picked.value : 0)] || vs[0] : null;
  const values = PF.mercariValues(last.listing, last.product, variant, {
    footer: settings.mercariFooter,
    shippingFrom: settings.mercariFrom,
    shippingDays: settings.mercariDays,
  });
  begin($('fillMercari'), 'メルカリに入力中…', '【1/2】準備しています…');
  let ok = false;
  let doneText = '';
  try {
    if (withImages) {
      const p = PF.ensureItemId(last.product, BuymaPageReader.shortHash);
      let images = await readyImagesFor(p);
      if (!images) {
        const s = await api.getSettings();
        const { files } = await buildChosenImages(p, s, (i, n) => setStatus(`【1/2】画像を準備しています… ${i}/${n}（このまま開いておいてください）`));
        images = files.map((f) => ({ name: f.name, type: 'image/jpeg', base64: BuymaImages.bytesToBase64(f.data) }));
      }
      images = images.slice(0, 20);
      // 1枚目の左上に、サイズ（色が2つ以上なら色も）の文字を入れる
      if (images.length && $('mercariLabel').checked && values.label) {
        const s = await api.getSettings();
        const bytes = Uint8Array.from(atob(images[0].base64), (c) => c.charCodeAt(0));
        const labeled = await BuymaImages.addCornerLabel(bytes, values.label, s.jpegQuality);
        images = [{ ...images[0], base64: BuymaImages.bytesToBase64(labeled) }, ...images.slice(1)];
      }
      values.images = images;
    }
    setStatus('【2/2】メルカリの画面に入れています…');
    const r = await runInMercari(fillActiveMercariPage, [values]);
    if (!r) throw new Error('結果が返ってきませんでした');
    if (variant && variant.key) {
      const all = { ...(settings.mercariDone || {}) };
      const k = mercariDoneKey(last);
      all[k] = Array.from(new Set([...(all[k] || []), variant.key]));
      settings = await api.saveSettings({ mercariDone: all });
      renderMercariVariants(last);
    }
    const parts = [];
    if (r.filled.length) parts.push(`${r.filled.join('・')} を入れました`);
    if (r.skipped.length) parts.push(`${r.skipped.join('・')} はすでに入っていたので、そのままにしました`);
    if (r.missing.length) parts.push(`${r.missing.join('・')} は見つかりませんでした`);
    if (imagesDenied) parts.push('画像は、許可がなかったので入れていません');
    ok = !!values.price;
    const rest = vs.filter((v) => !mercariDoneList(last).includes(v.key));
    doneText =
      (ok ? `✓ メルカリへの入力が終わりました${variant && variant.key ? `（${variant.key}）` : ''}。` : '⚠ 価格が決まっていないので、価格は入れていません。メルカリの画面で入れてください。') +
      (parts.join('。') || '入れる項目がありませんでした') +
      '。カテゴリと配送の方法を選び、内容を確かめてから「出品する」を押してください。' +
      (variant && rest.length ? ` 次は「${rest[0].key}」です。出品が終わったら、メルカリの新しい出品画面を開いて、もう一度「メルカリに反映」を押してください。` : '');
  } catch (e) {
    doneText = 'メルカリの画面に入れられませんでした。ページを再読み込みしてから、もう一度お試しください。';
  } finally {
    finish($('fillMercari'), ok, doneText);
  }
}

async function saveMercariInfo() {
  if (!(await ensureSiteAccess(tab))) return setStatus('メルカリの画面を読む許可がないため、調べられませんでした', 'error');
  $('inspectMercari').disabled = true;
  try {
    const info = await runInMercari(inspectActiveMercari);
    const blob = new Blob([JSON.stringify(info, null, 1)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    await chrome.downloads.download({ url, filename: 'mercari-sell-page.json' });
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    setStatus('保存しました。「ダウンロード」フォルダの mercari-sell-page.json をチャットに送ってください');
  } catch (e) {
    setStatus('調べられませんでした。ページを再読み込みしてから、もう一度お試しください。');
  } finally {
    $('inspectMercari').disabled = false;
  }
}

// ---- タブの切り替え（サイドパネルは開いたままなので、今見ているタブに合わせて中身を変える） ----
/** 同じページか（BUYMA の「?tab=b」のように、ページの中の操作で URL の後ろだけ変わるときは、同じページとみなす） */
function samePage(a, b) {
  try {
    const x = new URL(a);
    const y = new URL(b);
    if (x.origin !== y.origin || x.pathname !== y.pathname) return false;
    // 商品ページは id で見分ける（タオバオ・天猫）。それ以外の後ろの部分の違いは気にしない
    return (x.searchParams.get('id') || '') === (y.searchParams.get('id') || '');
  } catch (e) {
    return a === b;
  }
}
// 作業中は、作業を始めたタブのまま最後まで進める（ほかの画面を開いても作業は止まらない）
async function followActiveTab() {
  if (busyNow || imagesBusy) {
    tabChangedWhileBusy = true;
    return;
  }
  tabChangedWhileBusy = false;
  let t;
  try {
    [t] = await chrome.tabs.query({ active: true, currentWindow: true });
  } catch (e) {
    return;
  }
  if (!t || (tab && t.id === tab.id && samePage(t.url, tab.url))) return;
  tab = t;
  product = null;
  listing = null;
  for (const id of ['buymaBox', 'mercariBox', 'confirm', 'listing', 'tools', 'stockBox']) $(id).hidden = true;
  $('stockResult').replaceChildren();
  $('extract').hidden = false;
  await showTabContent();
}
async function showTabContent() {
  if (tab && PF.isBuymaUrl(tab.url)) await showBuymaBox();
  else if (tab && PF.isMercariUrl(tab.url)) await showMercariBox();
  $('stockBox').hidden = !(tab && SR.detectSource(tab.url));
  await loadState();
  if (product) {
    renderForm(product);
    autoPrepareImages();
  }
  if (listing) renderListing(listing);
}
chrome.tabs.onActivated.addListener(() => followActiveTab());
chrome.tabs.onUpdated.addListener((id, info) => {
  if (tab && id === tab.id && info.url) followActiveTab();
  else if (info.status === 'complete' && (!tab || id !== tab.id)) followActiveTab();
});
if (chrome.windows && chrome.windows.onFocusChanged) chrome.windows.onFocusChanged.addListener(() => followActiveTab());

// ---- 在庫チェック（タオバオ・天猫）----
// 守ること：あなたが開いたページの中身を読むだけ。タオバオへの追加アクセス・自動クリック・自動巡回はしない。
// BUYMA への反映はここではしない（次の段階で、BUYMA の公式 API からまとめて送る）。
const SR = BuymaStockReader;
const STOCK_STATUS = { available: '買付可', out: '在庫なし' };
const STOCK_REASON = {
  in_stock: '在庫あり',
  sold_out: '売り切れ',
  preorder: '予約販売',
  unknown: '判断できない',
  no_sku: 'タオバオにない組み合わせ',
};

/** 開いているページから在庫を読む（script に元データがなければ、ページの変数から写して読む） */
async function readStockFromTab() {
  const target = { tabId: tab.id };
  await chrome.scripting.executeScript({ target, files: ['src/stock-reader.js'] });
  const run = async (extra) =>
    (await chrome.scripting.executeScript({ target, func: (t) => BuymaStockReader.readStock(document, location.href, t), args: [extra] }))[0].result;
  let read = await run([]);
  if (read && !read.ok && read.reason === 'no_data') {
    const [{ result: text }] = await chrome.scripting.executeScript({ target, world: 'MAIN', func: SR.pageDataText });
    if (text) read = await run([text]);
  }
  return read;
}

function openDashboard(url) {
  if (url) chrome.tabs.create({ url });
}

const jst = (iso) => new Date(iso).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const jstDay = (iso) => new Date(iso).toLocaleDateString('ja-JP', { timeZone: 'Asia/Tokyo' });

/** どの商品を、いつチェックしたかを、結果のいちばん上に出す */
function stockHeader(r, stock) {
  const p = r.product || {};
  const card = el('div', { className: 'stock-head' });
  if (p.image) card.append(el('img', { src: p.image, alt: '', referrerPolicy: 'no-referrer' }));
  const info = el('div');
  info.append(el('b', {}, p.title || stock.title || '（名前なし）'));
  info.append(el('div', { className: 'small muted' }, `${stock.source === 'tmall' ? '天猫' : 'タオバオ'}・商品番号 ${stock.itemId}`));
  if (p.checkedAt) info.append(el('div', { className: 'small' }, `チェックした日時：${jst(p.checkedAt)}`));
  if (p.prevCheckedAt) {
    const same = jstDay(p.prevCheckedAt) === jstDay(p.checkedAt || new Date().toISOString());
    info.append(
      el('div', { className: same ? 'small stock-again' : 'small muted' }, same ? `この商品は今日すでにチェック済みでした（${jst(p.prevCheckedAt)}）` : `前回のチェック：${jst(p.prevCheckedAt)}`)
    );
  } else if (r.registered) {
    info.append(el('div', { className: 'small muted' }, '今回が初めてのチェックです'));
  }
  if (r.summary) info.append(el('div', { className: 'small' }, `組み合わせ ${r.summary.combos} 個を読み取り → BUYMA：買付可 ${r.summary.available}・在庫なし ${r.summary.out}`));
  card.append(info);
  return card;
}

function renderStockResult(r, stock) {
  const box = $('stockResult');
  box.replaceChildren(stockHeader(r, stock));
  if (!r.registered) {
    box.append(el('p', { className: 'small' }, `この商品（色・サイズの組み合わせ ${stock.skus.length} 個）は、まだ在庫チェックに登録されていません。`));
    const b = el('button', {}, '在庫チェックに登録');
    b.addEventListener('click', () => stockCheck(true));
    box.append(b);
    return;
  }
  const edit = el('button', { className: 'ghost' }, '対応表を開く（管理画面）');
  edit.addEventListener('click', () => openDashboard(r.editUrl));
  if (r.added > 0) box.append(el('p', { className: 'stock-warn' }, `新しい色・サイズが ${r.added} 個見つかりました。対応表で BUYMA での名前を入れてください（入れるまでは BUYMA に送りません）。`));
  if (r.problems && r.problems.length) {
    box.append(el('p', { className: 'small' }, 'BUYMA に送る在庫を作るには、管理画面で対応表を仕上げてください：'));
    const ul = el('ul', { className: 'stock-problems small' });
    for (const p of r.problems) ul.append(el('li', {}, p));
    box.append(ul, edit);
    return;
  }
  if (r.notices && r.notices.length) {
    const w = el('div', { className: 'stock-warn small' });
    w.append(el('b', {}, 'お知らせ：次の組み合わせは在庫なしにします'));
    const ul = el('ul');
    for (const n of r.notices) ul.append(el('li', {}, `${n.label}：${n.kind === 'preorder' ? '予約販売のため' : '判断できないため'}`));
    w.append(ul);
    box.append(w);
  }
  const changes = r.changes || [];
  if (!changes.length) {
    box.append(el('p', { className: 'ready' }, '✓ 前回 BUYMA に送った在庫から、変わったところはありません'));
  } else {
    box.append(
      el(
        'p',
        { className: 'small' },
        r.firstTime
          ? `まだ BUYMA に送ったことがないため、全部の組み合わせ（${changes.length} 個）を出しています。`
          : `前回から変わったところが ${changes.length} 個あります。`
      )
    );
    const table = el('table', { className: 'stock' });
    const head = el('tr');
    for (const h of ['色', 'サイズ', '前回', '今回', '理由']) head.append(el('th', {}, h));
    table.append(head);
    for (const c of changes) {
      const tr = el('tr');
      tr.append(
        el('td', {}, c.color),
        el('td', {}, c.size),
        el('td', {}, c.from ? STOCK_STATUS[c.from] : '—'),
        el('td', { className: 'st-' + c.to }, STOCK_STATUS[c.to] || c.to),
        el('td', {}, STOCK_REASON[c.reason] || c.reason)
      );
      table.append(tr);
    }
    box.append(table);
    box.append(el('p', { className: 'small muted' }, 'BUYMA への反映（公式 API でまとめて送る）は、次の段階で作ります。今はまだ BUYMA には何も送っていません。'));
  }
  box.append(edit);
}

async function stockCheck(register) {
  if (!requireActive()) return;
  if (!tab || !SR.detectSource(tab.url)) return setStatus('タオバオか天猫の商品ページを開いてから押してください', 'error');
  if (!(await ensureSiteAccess(tab))) return setStatus('このサイトを読む許可がないため、読み取れませんでした', 'error');
  const btn = $('stockCheck');
  begin(btn, '読み取り中…', register ? '在庫チェックに登録しています…' : '在庫を読み取っています…');
  try {
    let read;
    try {
      read = await readStockFromTab();
    } catch (e) {
      throw new Error('このページは読み取れませんでした。ページを開き直してから、もう一度押してください');
    }
    if (!read || !read.ok) {
      throw new Error(
        read && read.reason === 'no_data'
          ? 'このページから在庫の情報が見つかりませんでした。ページを開き直す（F5）か、ログインしてから、もう一度押してください'
          : 'タオバオか天猫の商品ページを開いてから押してください'
      );
    }
    const { ok, reason, ...stock } = read;
    if (!stock.skus.length) throw new Error('この商品には色・サイズの組み合わせがありません（在庫チェックは色・サイズのある商品が対象です）');
    const r = await api.stockCheck(stock, register);
    renderStockResult(r, stock);
    if (register && r.registered) openDashboard(r.editUrl);
    finish(
      btn,
      true,
      !r.registered
        ? '在庫を読み取りました。この商品はまだ登録されていません'
        : register
          ? '✓ 登録しました。管理画面で BUYMA の色・サイズとの対応を決めてください'
          : '✓ 在庫を読み取りました'
    );
  } catch (e) {
    finish(btn, false, e.message || String(e));
  }
}
$('stockCheck').addEventListener('click', () => stockCheck(false));

// ---- はじめに ----
async function init() {
  $('ver').textContent = 'v' + chrome.runtime.getManifest().version;
  $('fCurrency').replaceChildren(...PF.CURRENCIES.map((c) => el('option', { value: c }, c)));
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  settings = await api.getSettings();
  renderPriceMode();
  await showTabContent();
  loadAccount();
}

$('extract').addEventListener('click', extract);
$('fillBuyma').addEventListener('click', fillBuyma);
$('fillMercari').addEventListener('click', fillMercari);
$('inspectMercari').addEventListener('click', saveMercariInfo);
for (const id of ['mercariFrom', 'mercariDays', 'mercariFooter', 'mercariLabel']) $(id).addEventListener('change', saveMercariOptions);
$('importShipping').addEventListener('click', importShipping);
$('inspectVariation').addEventListener('click', saveVariationInfo);
// 販売価格の決め方（設定の計算式／表示価格＋○円）。選んだもの・入れた金額は覚えて、次の商品でも使う
function renderPriceMode() {
  $('pmFormula').checked = settings.priceMode !== 'add';
  $('pmAdd').checked = settings.priceMode === 'add';
  $('priceExpr').value = settings.priceExpr || '';
}
/** 式に使える文字か（くわしい確かめはサーバーで行い、おかしければ出品データの画面でお知らせする） */
const EXPR_CHARS = /^[0-9０-９.,，．+\-*/×÷＋－−ー()（）xXｘＸ✕表示価格円元送料原値タオバ淘宝\s]+$/;
async function savePriceMode(mode) {
  const raw = $('priceExpr').value.trim();
  if (mode === 'add' && raw && !EXPR_CHARS.test(raw)) {
    setStatus('計算式に使えない文字があります。数字・x・＋−×÷・かっこで書いてください（例：×1.3+2000）');
    return;
  }
  const patch = { priceMode: mode, priceExpr: raw };
  if (mode === 'add' && !raw) patch.priceExpr = '+3000'; // はじめて選んだときの式
  settings = await api.saveSettings(patch);
  renderPriceMode();
  setStatus(
    settings.priceMode === 'add'
      ? `販売価格は「表示価格（円）${settings.priceExpr}」の計算式で決めます。次の商品からも同じです`
      : '販売価格は、管理画面の「設定」の計算式で計算します。次の商品からも同じです'
  );
}
$('buymaCategory').addEventListener('change', async () => {
  settings = await api.saveSettings({ lastCategory: $('buymaCategory').value.trim() });
  setStatus(settings.lastCategory ? `カテゴリ「${settings.lastCategory}」を覚えました。次の商品も同じカテゴリを使います` : 'カテゴリを空にしました');
});
$('pmFormula').addEventListener('change', () => savePriceMode('formula'));
$('pmAdd').addEventListener('change', () => savePriceMode('add'));
$('priceExpr').addEventListener('change', () => savePriceMode('add'));
$('vision').addEventListener('click', fillFromScreenshot);
$('generate').addEventListener('click', generate);
for (const id of ['fTitle', 'fPriceMin', 'fPriceMax', 'fCurrency', 'fColors', 'fSizes', 'fSpecs']) {
  $(id).addEventListener('change', saveState);
}
$('copyAll').addEventListener('click', () => copyText(PF.listingText(readListingFields()), '全部の項目'));
$('saveListing').addEventListener('click', () => patchListing({}, '保存しました'));
$('markListed').addEventListener('click', () => patchListing({ status: 'listed' }, '出品済みにしました'));
$('zip').addEventListener('click', downloadZip);
$('prepareImages').addEventListener('click', () => {
  if (!product) return;
  askImageAccess(product.images).then((granted) => (granted ? prepareImagePlan() : setStatus('画像の場所への許可がないため、画像を作れませんでした')));
});
$('openOptions').addEventListener('click', (e) => {
  e.preventDefault();
  chrome.runtime.openOptionsPage();
});
$('copy').addEventListener('click', () => copyText(JSON.stringify({ product, listing }, null, 2), 'JSON'));
$('save').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify({ product, listing }, null, 2)], { type: 'application/json' });
  const a = el('a', { href: URL.createObjectURL(blob), download: `taobao_${(product && product.itemId) || 'item'}.json` });
  a.click();
  URL.revokeObjectURL(a.href);
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.auth) loadAccount();
  if (area === 'local' && changes.settings) api.getSettings().then((s) => (settings = s));
});
init();
