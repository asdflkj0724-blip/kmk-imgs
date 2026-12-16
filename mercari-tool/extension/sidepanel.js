/*
 * サイドパネル（拡張機能のボタンを押すと画面の右側に出る）
 * ログイン → ライブラリの商品を選ぶ → 確認・修正 → 出品画面にボタン1つで入力（確定は本人）
 */
'use strict';

const $ = (id) => document.getElementById(id);
const h = FrimaEditor.h;
const I = FrimaItem;
const CFG = FrimaConfig;

const settings = FrimaSettings.createSettings();
const supa = FrimaSupa.createSupa({ getConfig: () => settings.connection() });
const lib = FrimaLibrary.createLibrary(supa);

const state = {
  session: null,
  libraries: [],
  library: null, // { library_id, name, role, owner_email }
  items: [],
  thumbs: {}, // path → 一時的に見られるURL
  templates: [],
  platform: 'mercari',
  tab: null, // 今開いているタブ { id, url }
  editor: null,
};

const adapter = () => FrimaPlatforms[state.platform] || FrimaPlatforms.mercari;
const isOwner = () => !!state.library && state.library.role === 'owner';

// ---------------------------------------------------------------- 画面の道具

function setStatus(text, kind) {
  const el = $('status');
  el.hidden = !text;
  el.textContent = text || '';
  el.className = 'status' + (kind ? ' ' + kind : '');
}

/** ボタンを押している間は押せないようにし、エラーは画面に出す */
async function busy(btn, label, fn) {
  const old = btn ? btn.textContent : '';
  if (btn) {
    btn.disabled = true;
    btn.textContent = label;
  }
  try {
    return await fn();
  } catch (e) {
    console.error(e);
    setStatus(e && e.message ? e.message : String(e), 'err');
    if (e && e.status === 401 && !(await supa.getSession())) showLogin();
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = old;
    }
  }
}

async function copyText(text, label) {
  try {
    await navigator.clipboard.writeText(text || '');
    setStatus(`${label}をコピーしました`, 'ok');
  } catch (e) {
    setStatus('コピーできませんでした', 'err');
  }
}

function yen(n) {
  return n === null || n === undefined ? '価格なし' : `¥${Number(n).toLocaleString('ja-JP')}`;
}

function when(iso) {
  const d = new Date(iso);
  return isNaN(d) ? '' : d.toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

// ---------------------------------------------------------------- 販売先の切り替え

function renderPlatforms() {
  const nav = $('platforms');
  nav.textContent = '';
  for (const id of CFG.platforms) {
    const p = FrimaPlatforms[id];
    if (!p) continue;
    nav.append(
      h(
        'button',
        {
          type: 'button',
          'aria-pressed': String(state.platform === id),
          onclick: async () => {
            if (!p.enabled) {
              $('platformNote').hidden = false;
              $('platformNote').textContent = `${p.name}：${p.comingSoon}`;
              return;
            }
            $('platformNote').hidden = true;
            state.platform = id;
            await settings.save({ platform: id });
            renderPlatforms();
            refreshContext();
          },
        },
        p.name + (p.enabled ? '' : '（準備中）')
      )
    );
  }
}

// ---------------------------------------------------------------- ログイン

function showLogin() {
  $('login').hidden = false;
  $('main').hidden = true;
}

async function sendCode() {
  const email = $('email').value.trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return setStatus('メールアドレスを入れてください', 'err');
  await busy($('sendCode'), '送っています…', async () => {
    await supa.sendCode(email);
    $('codeBox').hidden = false;
    $('code').focus();
    setStatus(`${email} にコードを送りました。メールに書かれた6桁の数字を入れてください。`, 'ok');
  });
}

async function verify() {
  await busy($('verify'), '確認しています…', async () => {
    await supa.verifyCode($('email').value, $('code').value);
    setStatus('');
    await showMain();
  });
}

async function google() {
  await busy($('google'), 'ログインしています…', async () => {
    const redirect = chrome.identity.getRedirectURL();
    const url = await supa.googleUrl(redirect);
    const back = await chrome.identity.launchWebAuthFlow({ url, interactive: true });
    await supa.finishRedirect(back);
    setStatus('');
    await showMain();
  });
}

// ---------------------------------------------------------------- ログイン後

async function showMain() {
  state.session = await supa.getSession();
  $('login').hidden = true;
  $('main').hidden = false;
  $('account').textContent = state.session.email || 'ログイン中';
  await Promise.all([loadLibraries(), loadTemplates()]);
}


async function loadLibraries() {
  state.libraries = await lib.myLibraries();
  const saved = (await settings.get()).libraryId;
  state.library = state.libraries.find((l) => l.library_id === saved) || state.libraries[0] || null;
  const sel = $('library');
  sel.textContent = '';
  for (const l of state.libraries) {
    const name = l.role === 'owner' ? 'マイライブラリ（自分）' : `${l.owner_name || l.owner_email || 'スタッフ'} さんのライブラリ`;
    sel.append(h('option', { value: l.library_id }, name));
  }
  if (state.library) sel.value = state.library.library_id;
  // お店で1つのライブラリを使うので、ふだんは選ぶ欄を出さない
  sel.hidden = state.libraries.length <= 1;
  document.querySelector('label[for=library]').hidden = sel.hidden;
  $('account').textContent = (state.session.email || 'ログイン中') + (state.library ? (isOwner() ? '（持ち主）' : '（スタッフ）') : '');
  await onLibraryChanged();
}

async function onLibraryChanged() {
  $('detail').hidden = true;
  $('itemList').hidden = false;
  document.querySelector('[data-tab=register]').hidden = !isOwner();
  document.querySelector('[data-tab=friends]').hidden = !isOwner();
  if (!isOwner() && ['register', 'friends'].includes(currentTab())) selectTab('items');
  await loadItems();
  if (currentTab() === 'friends') loadFriends();
}

async function loadItems() {
  if (!state.library) return;
  const [items, libs] = await Promise.all([lib.listItems(state.library.library_id), lib.myLibraries().catch(() => null)]);
  state.items = items;
  // 登録した数と上限（数はデータベースで数えたもの）
  const fresh = libs && libs.find((l) => l.library_id === state.library.library_id);
  if (fresh) Object.assign(state.library, { item_count: fresh.item_count, max_items: fresh.max_items });
  renderCount();
  const paths = state.items.map((x) => x.imagePaths[0]).filter((p) => p && !state.thumbs[p]);
  if (paths.length) {
    const urls = await lib.thumbs(paths).catch(() => []);
    paths.forEach((p, i) => (state.thumbs[p] = urls[i] || ''));
  }
  renderList();
}

/** 登録した商品の数を、上限と一緒に目で見て分かるように出す */
function renderCount() {
  const lb = state.library;
  const n = lb && Number.isFinite(lb.item_count) ? lb.item_count : state.items.length;
  const max = lb && lb.max_items;
  for (const box of document.querySelectorAll('[data-count]')) {
    box.textContent = '';
    box.hidden = !lb;
    if (!lb) continue;
    if (!max) {
      box.className = 'item-count';
      box.append(h('div', { class: 'num' }, '登録した商品：', h('b', null, String(n)), '件'));
      continue;
    }
    const rate = Math.min(1, n / max);
    box.className = 'item-count' + (n >= max ? ' full' : rate >= 0.9 ? ' near' : '');
    box.append(
      h('div', { class: 'num' }, '登録した商品：', h('b', null, String(n)), `件 ／ 上限 ${max}件`),
      h('div', { class: 'bar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(max), 'aria-valuenow': String(n) }, h('span', { style: `width:${(rate * 100).toFixed(1)}%` })),
      h('div', { class: 'small muted' }, n >= max ? '上限に達しました。新しく登録するには、使わなくなった商品を削除してください（登録済みの商品を読み取り直して新しくするのはできます）。' : `あと ${max - n}件 登録できます`)
    );
  }
}

function renderList() {
  const box = $('itemList');
  box.textContent = '';
  const q = $('search').value;
  const list = state.items.filter((x) => I.matches(x, q));
  if (!state.items.length) {
    box.append(
      h('p', { class: 'small muted' }, isOwner() ? 'まだ商品がありません。「登録」タブから登録してください。' : 'まだ商品がありません。持ち主が登録するのを待ってください。')
    );
    return;
  }
  if (!list.length) box.append(h('p', { class: 'small muted' }, '見つかりませんでした'));
  for (const it of list) {
    const thumb = it.imagePaths[0] && state.thumbs[it.imagePaths[0]];
    box.append(
      h(
        'div',
        { class: 'card', tabindex: '0', role: 'button', onclick: () => openDetail(it), onkeydown: (e) => e.key === 'Enter' && openDetail(it) },
        thumb ? h('img', { src: thumb, alt: '' }) : h('div', { class: 'thumb-empty' }),
        h('div', null, h('div', { class: 't' }, it.title || '（商品名なし）'), h('div', { class: 'p' }, `${yen(it.price)}・写真${it.imagePaths.length}枚`))
      )
    );
  }
}

// ---------------------------------------------------------------- 商品の詳細（持ち主：編集／スタッフ：コピー出品）

const draftKey = (id) => `draft:${state.library ? state.library.library_id : ''}:${id || 'new'}`;

async function loadDraft(id) {
  return (await settings.storage.get(draftKey(id))) || null;
}

function saveDraft(id, item) {
  settings.storage.set(draftKey(id), { item, savedAt: Date.now() });
}

async function imagesForPaths(paths) {
  const missing = paths.filter((p) => !state.thumbs[p]);
  if (missing.length) {
    const urls = await lib.thumbs(missing).catch(() => []);
    missing.forEach((p, i) => (state.thumbs[p] = urls[i] || ''));
  }
  return paths.map((p) => ({ path: p, url: state.thumbs[p] }));
}

async function openDetail(item) {
  const mode = isOwner() ? 'edit' : 'copy';
  let shown = item;
  let restored = false;
  if (mode === 'copy') {
    const d = await loadDraft(item.id);
    if (d && d.item) {
      shown = Object.assign({}, item, d.item, { id: item.id, libraryId: item.libraryId, imagePaths: item.imagePaths });
      restored = true;
    }
  }
  $('itemList').hidden = true;
  $('search').hidden = true;
  const box = $('detail');
  box.hidden = false;
  box.textContent = '';
  const back = h('a', { href: '#', class: 'back', onclick: (e) => (e.preventDefault(), closeDetail()) }, '← 一覧に戻る');
  const head = [back];
  if (restored)
    head.push(
      h(
        'p',
        { class: 'small' },
        '前回あなたが直した内容を開きました。',
        h('a', { href: '#', onclick: async (e) => (e.preventDefault(), await settings.storage.remove(draftKey(item.id)), openDetail(item)) }, '持ち主の内容に戻す')
      )
    );
  const form = h('div');
  box.append(...head, form);
  state.editor = FrimaEditor.createEditor({
    container: form,
    adapter: adapter(),
    mode,
    item: shown,
    images: await imagesForPaths(item.imagePaths),
    templates: state.templates,
    onCopy: copyText,
    onError: (m) => setStatus(m, 'err'),
    onChange: mode === 'copy' ? (it) => saveDraft(item.id, it) : null,
    onFill: (it, imgs, btn) => fillSellPage(Object.assign(it, { id: item.id, libraryId: item.libraryId }), imgs, btn),
    onDownload: (imgs) => downloadImages(item, imgs),
    onSave: (it, imgs, btn) =>
      busy(btn, '保存しています…', async () => {
        await lib.saveItem(state.library.library_id, Object.assign(it, { id: item.id }), imgs, (i, n) => (btn.textContent = `写真を送っています（${i}/${n}）…`));
        setStatus('保存しました', 'ok');
        await loadItems();
        closeDetail();
      }),
    onDelete: async (it) => {
      if (!confirm(`「${it.title}」を削除します。スタッフも使えなくなります。よろしいですか？`)) return;
      await busy(null, '', async () => {
        await lib.deleteItem(item);
        setStatus('削除しました', 'ok');
        await loadItems();
        closeDetail();
      });
    },
  });
  refreshContext();
}

function closeDetail() {
  $('detail').hidden = true;
  $('detail').textContent = '';
  $('itemList').hidden = false;
  $('search').hidden = false;
  state.editor = null;
  refreshContext();
}

// ---------------------------------------------------------------- 出品画面への入力

async function blobOf(im) {
  if (im.blob) return im.blob;
  if (im.path) return lib.downloadImage(im.path);
  throw new Error('写真を読めませんでした');
}

async function fillSellPage(item, imgs, btn) {
  await busy(btn, '入力しています…', async () => {
    const tab = await activeTab();
    const ad = adapter();
    if (!tab || !ad.isSellPage(tab.url)) throw new Error('メルカリの出品画面（新しく出品する画面）を開いてから押してください。');
    const images = [];
    for (let i = 0; i < Math.min(imgs.length, ad.LIMITS.imagesMax); i++) {
      btn.textContent = `写真を準備しています（${i + 1}/${imgs.length}）…`;
      const blob = await blobOf(imgs[i]);
      images.push({ base64: await FrimaImages.blobToBase64(blob), name: FrimaImages.fileName('photo', i), type: blob.type || 'image/jpeg' });
    }
    btn.textContent = '入力しています…';
    const overrides = await settings.overrides();
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ad.pageFiles });
    const [res] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: (g, values, imgs2, ov) => globalThis[g].fill(document, values, imgs2, ov),
      // 管理番号を付けた形で入れる
      args: [ad.pageGlobal, I.forListing(item), images, overrides],
    });
    const r = (res && res.result) || { filled: [], skipped: [], manual: [] };
    const lines = (r.notes || []).map((n) => '⚠ ' + n);
    if (r.filled.length) lines.push('入れました：' + r.filled.join('・'));
    if (r.skipped.length) lines.push('入っていたので変えていません：' + r.skipped.join('・'));
    if (r.manual.length) lines.push('手で選んでください：\n' + r.manual.map((m) => '・' + m).join('\n'));
    lines.push('内容を確かめて、『出品する』はご自身で押してください。');
    setStatus(lines.join('\n'), r.filled.length ? 'ok' : 'err');
  });
}

async function downloadImages(item, imgs) {
  await busy(null, '', async () => {
    if (!imgs.length) throw new Error('保存する写真がありません');
    const base = (item.id || 'item').slice(0, 8);
    for (let i = 0; i < imgs.length; i++) {
      const blob = await blobOf(imgs[i]);
      const url = URL.createObjectURL(blob);
      await chrome.downloads.download({ url, filename: `frima-copy/${FrimaImages.fileName(base, i)}` });
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    }
    setStatus(`写真を${imgs.length}枚保存しました（ダウンロードの「frima-copy」フォルダ）`, 'ok');
  });
}

// ---------------------------------------------------------------- 登録（持ち主）

async function openRegister(item, images, note, existing) {
  // 新しく登録するときは、次の管理番号を案として入れておく（自由に変えられる）
  if (!existing && !item.manageNo) item = Object.assign({}, item, { manageNo: I.nextManageNo(state.items.map((x) => x.manageNo)) });
  $('registerIntro').hidden = true;
  const box = $('registerForm');
  box.hidden = false;
  box.textContent = '';
  const form = h('div');
  box.append(
    h('a', { href: '#', class: 'back', onclick: (e) => (e.preventDefault(), closeRegister()) }, '← やめる'),
    note ? h('p', { class: 'small' }, note) : '',
    form
  );
  state.editor = FrimaEditor.createEditor({
    container: form,
    adapter: adapter(),
    mode: existing ? 'edit' : 'new',
    item,
    images,
    templates: state.templates,
    onCopy: copyText,
    onError: (m) => setStatus(m, 'err'),
    onChange: existing ? null : (it) => saveDraft('new', it),
    onFill: (it, imgs, btn) => fillSellPage(it, imgs, btn),
    onDelete: async () => {
      if (!existing || !confirm(`「${existing.title}」を削除します。スタッフも使えなくなります。よろしいですか？`)) return;
      await busy(null, '', async () => {
        await lib.deleteItem(existing);
        setStatus('削除しました', 'ok');
        closeRegister();
        await loadItems();
      });
    },
    onDownload: (imgs) => downloadImages(item, imgs),
    onSave: (it, imgs, btn) =>
      busy(btn, '登録しています…', async () => {
        if (existing) it.id = existing.id;
        await lib.saveItem(state.library.library_id, it, imgs, (i, n) => (btn.textContent = `写真を送っています（${i}/${n}）…`));
        await settings.storage.remove(draftKey('new'));
        setStatus(existing ? '新しい内容に置き換えました。' : 'ライブラリに登録しました。スタッフも使えるようになりました。', 'ok');
        closeRegister();
        await loadItems();
      }),
  });
  refreshContext();
}

function closeRegister() {
  $('registerForm').hidden = true;
  $('registerForm').textContent = '';
  $('registerIntro').hidden = false;
  state.editor = null;
}

/** 写真の URL（メルカリの写真・ページの中の画像データ）を取り込み、縮めた JPEG にする */
async function importImages(urls, onEach) {
  const images = [];
  for (let i = 0; i < urls.length; i++) {
    if (onEach) onEach(i + 1, urls.length);
    try {
      const res = await fetch(urls[i], { credentials: 'omit' });
      if (!res.ok) throw new Error(String(res.status));
      const blob = await FrimaImages.toJpeg(await res.blob(), { maxPx: CFG.imageMaxPx });
      images.push({ blob, url: URL.createObjectURL(blob) });
    } catch (e) {
      console.warn('写真を取り込めませんでした', urls[i], e);
    }
  }
  return images;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** タブの中で、ページの部品を入れてから関数を動かす */
async function runInTab(tabId, name, ...args) {
  const ad = adapter();
  await chrome.scripting.executeScript({ target: { tabId }, files: ad.pageFiles });
  const [res] = await chrome.scripting.executeScript({
    target: { tabId },
    func: (g, fn, a) => globalThis[g][fn](document, ...a),
    args: [ad.pageGlobal, name, args],
  });
  return res && res.result;
}

/** 裏で開いた編集画面が読み込み終わるのを待つ（最大30秒） */
async function waitEditForm(tabId, overrides) {
  for (let i = 0; i < 60; i++) {
    await sleep(500);
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab) throw new Error('タブが閉じられました');
    if (tab.status !== 'complete') continue;
    const r = await runInTab(tabId, 'editFormReady', overrides).catch(() => null);
    if (r && r.ready) {
      if (!r.hasPhoto) await sleep(1500); // 写真が出るのを少し待つ
      return r;
    }
  }
  throw new Error('編集画面が開けませんでした（時間切れ）');
}

/**
 * 出品の一覧から、まだ登録していない商品をまとめて登録する。
 * 1件ずつ編集画面を裏で開いて読み取り、登録して閉じる（メルカリの出品は変えない）。
 * メルカリに負担をかけないよう、1件ごとに少し間をあける。
 */
async function bulkRegister() {
  const btn = $('bulkRegister');
  const log = $('bulkLog');
  await busy(btn, '準備しています…', async () => {
    const tab = await activeTab();
    const ad = adapter();
    if (!tab || !ad.isListingsPage(tab.url))
      throw new Error('メルカリの「出品した商品」の一覧（マイページ → 出品した商品）を開いてから押してください。');
    if (!isOwner()) throw new Error('まとめて登録できるのは持ち主だけです。');
    const scan = (await runInTab(tab.id, 'listingScan')) || { ids: [], paused: [] };
    const ids = scan.ids || [];
    const pausedNote = scan.paused && scan.paused.length ? `\n（公開停止中の${scan.paused.length}件は登録しません）` : '';
    if (!ids.length)
      throw new Error(scan.paused && scan.paused.length
        ? `この画面の商品は、すべて公開停止中です（${scan.paused.length}件）。公開停止中の商品は登録しません。`
        : 'この画面に商品が見つかりませんでした。一覧が出ているか確かめてください。');
    await loadItems();
    const have = new Set(state.items.map((x) => x.sourceUrl));
    let todo = ids.filter((id) => !have.has(`https://jp.mercari.com/item/${id}`));
    const lb = state.library;
    const room = lb && lb.max_items ? Math.max(0, lb.max_items - (lb.item_count || 0)) : todo.length;
    if (!todo.length) return setStatus(`この一覧の${ids.length}件は、すべて登録済みです。${pausedNote}`, 'ok');
    let note = '';
    if (todo.length > room) {
      note = `\n上限（${lb.max_items}件）まで、あと${room}件しか登録できないため、上から${room}件だけ登録します。`;
      todo = todo.slice(0, room);
    }
    if (!todo.length) throw new Error(`上限（${lb.max_items}件）に達しているため、登録できません。`);
    if (!confirm(`この一覧の${ids.length}件のうち、まだ登録していない${todo.length}件を登録します。${pausedNote}${note}\n1件に10〜20秒ほどかかります。途中で「止める」を押すと止まります。始めますか？`)) return;

    const overrides = await settings.overrides();
    const nos = state.items.map((x) => x.manageNo);
    const done = [];
    const failed = [];
    const skipped = [];
    state.bulkStop = false;
    $('bulkStop').hidden = false;
    log.hidden = false;
    const show = (now) =>
      (log.textContent = `${done.length + failed.length}／${todo.length}件 済み（登録 ${done.length}件・できなかった ${failed.length}件）${now ? '\n' + now : ''}`);
    try {
      for (const id of todo) {
        if (state.bulkStop) break;
        show(`読み取り中：${id}`);
        let t = null;
        try {
          t = await chrome.tabs.create({ url: ad.editUrlOf(id), active: false });
          const ready = await waitEditForm(t.id, overrides);
          if (ready && ready.paused) {
            skipped.push(id); // 一覧では分からなかったが、公開停止中だった
            continue;
          }
          const r = await runInTab(t.id, 'readEditForm', overrides);
          if (!r || !r.item || !r.item.title) throw new Error('読み取れませんでした');
          const images = await importImages(r.images || [], (i, n) => show(`写真を取り込み中：${id}（${i}/${n}）`));
          const manageNo = I.nextManageNo(nos);
          nos.push(manageNo);
          const item = I.normalize(Object.assign(r.item, { sourceUrl: `https://jp.mercari.com/item/${id}`, manageNo }));
          show(`登録中：${item.title}`);
          await lib.saveItem(state.library.library_id, item, images);
          images.forEach((im) => URL.revokeObjectURL(im.url));
          done.push(item.title);
        } catch (e) {
          console.warn('まとめて登録：できなかった商品', id, e);
          failed.push(`${id}（${e && e.message ? e.message : e}）`);
          if (/登録できる商品は/.test((e && e.message) || '')) break; // 上限
        } finally {
          if (t) await chrome.tabs.remove(t.id).catch(() => {});
        }
        show();
        await sleep(2000);
      }
    } finally {
      $('bulkStop').hidden = true;
      await loadItems();
    }
    const lines = [`まとめて登録：${done.length}件 登録しました。`];
    const pausedAll = (scan.paused || []).length + skipped.length;
    if (pausedAll) lines.push(`公開停止中の${pausedAll}件は登録しませんでした。`);
    if (state.bulkStop) lines.push('途中で止めました。もう一度押すと、続きから登録します。');
    if (failed.length) lines.push(`できなかった商品（${failed.length}件）：\n` + failed.map((f) => '・' + f).join('\n'), 'できなかった商品は、その商品の編集画面を開いて「このページを読み取る」で登録できます。');
    log.textContent = lines.join('\n');
    setStatus(lines[0], failed.length ? 'err' : 'ok');
  });
}

async function readPage() {
  await busy($('readPage'), '読み取っています…', async () => {
    const tab = await activeTab();
    const ad = adapter();
    const fromEdit = !!tab && !!ad.isEditPage && ad.isEditPage(tab.url);
    if (!tab || !(fromEdit || ad.isItemPage(tab.url)))
      throw new Error('メルカリの自分の出品ページ（jp.mercari.com/item/…）か、その「編集」画面を開いてから押してください。');
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ad.pageFiles });
    const [res] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: (g, ov, edit) => (edit ? globalThis[g].readEditForm(document, ov) : globalThis[g].readItem(document, ov)),
      args: [ad.pageGlobal, await settings.overrides(), fromEdit],
    });
    const r = res && res.result;
    if (!r) throw new Error('ページを読み取れませんでした。ページを開き直してからお試しください。');
    if (!r.isOwn)
      throw new Error(
        'あなたの出品ではないため読み取れません。\n他の人の出品の写真や文章は使えません（著作権・メルカリの規約）。自分の出品ページで押してください。'
      );
    const images = await importImages(r.images, (i, n) => ($('readPage').textContent = `写真を取り込んでいます（${i}/${n}）…`));
    const missed = r.images.length - images.length;
    const item = I.normalize(Object.assign(r.item, { sourceUrl: ad.itemUrlOf(tab.url) || r.item.sourceUrl }));
    const got = `ページから読み取りました（写真${images.length}枚${missed ? `、取り込めなかった写真${missed}枚` : ''}）。`;
    // 同じ出品ページを前にも読み取っている。メルカリで出品を別の商品に変えて使うことがあるので、
    // 「前の商品を新しくする」か「別の商品として登録する」かを本人に選んでもらう（勝手に上書きしない）
    const existing = item.sourceUrl && state.items.find((x) => x.sourceUrl === item.sourceUrl);
    if (existing) return chooseReplaceOrNew(item, images, got, existing);
    await openRegister(item, images, got + '内容を確かめてから登録してください。', null);
  });
}

function chooseReplaceOrNew(item, images, got, existing) {
  $('registerIntro').hidden = true;
  const box = $('registerForm');
  box.hidden = false;
  box.textContent = '';
  const sameTitle = I.normalize(existing).title === item.title;
  box.append(
    h('a', { href: '#', class: 'back', onclick: (e) => (e.preventDefault(), closeRegister()) }, '← やめる'),
    h('p', { class: 'small' }, got),
    h(
      'div',
      { class: 'choice' },
      h('p', null, h('b', null, 'この出品ページは、前にも登録しています。')),
      h('p', { class: 'small' }, '前に登録した商品：', h('b', null, existing.title || '（商品名なし）')),
      h('p', { class: 'small' }, '今のページの商品：', h('b', null, item.title || '（商品名なし）')),
      sameTitle ? '' : h('p', { class: 'small warn' }, '商品名が違います。メルカリで出品を別の商品に変えた場合は「別の商品として登録する」を選んでください（前の商品はそのまま残ります）。'),
      h('button', { id: 'registerAsNew', type: 'button', class: sameTitle ? 'ghost' : '', onclick: () => openRegister(Object.assign({}, item, { id: undefined }), images, got + '別の商品として登録します。前に登録した商品は、そのまま残ります。', null) }, '別の商品として登録する'),
      h('button', { id: 'replaceExisting', type: 'button', class: sameTitle ? '' : 'ghost', onclick: () => openRegister(Object.assign({}, item, { id: existing.id }), images, got + '「変更を保存する」で、前に登録した商品を今の内容に置き換えます。', existing) }, '前の商品を、今の内容で新しくする')
    )
  );
}

// ---------------------------------------------------------------- スタッフ

async function loadFriends() {
  if (!state.library || !isOwner()) return;
  const members = await lib.members(state.library.library_id);
  const staff = members.filter((m) => m.role === 'staff');
  const mem = $('members');
  mem.textContent = '';
  $('friendCount').textContent = `（${staff.length}人）`;
  if (!staff.length) mem.append(h('p', { class: 'small muted' }, 'まだ登録されていません（下の「足す」を見てください）'));
  for (const m of staff) mem.append(h('div', { class: 'line' }, h('span', null, m.name || m.email), h('span', { class: 'muted' }, when(m.joinedAt) + 'から')));
}

// ---------------------------------------------------------------- 定型文

async function loadTemplates() {
  state.templates = (await lib.templates().catch(() => [])) || [];
  const box = $('templateList');
  box.textContent = '';
  if (!state.templates.length) box.append(h('p', { class: 'small muted' }, 'まだありません'));
  for (const t of state.templates)
    box.append(
      h(
        'div',
        { class: 'line' },
        h('span', null, t.name),
        h('span', null,
          h('button', { class: 'mini', type: 'button', onclick: () => copyText(t.body, t.name) }, 'コピー'),
          h('button', { class: 'mini', type: 'button', onclick: () => busy(null, '', async () => (await lib.deleteTemplate(t.id), loadTemplates())) }, '削除')
        )
      )
    );
}

async function addTemplate() {
  const name = $('tplName').value.trim();
  const body = $('tplBody').value.trim();
  if (!name || !body) return setStatus('名前と文章を入れてください', 'err');
  await busy($('addTemplate'), '追加しています…', async () => {
    await lib.addTemplate(name, body);
    $('tplName').value = '';
    $('tplBody').value = '';
    setStatus('定型文を追加しました', 'ok');
    await loadTemplates();
  });
}

// ---------------------------------------------------------------- タブと、開いているページ

function currentTab() {
  const b = document.querySelector('#tabs [aria-selected=true]');
  return b ? b.dataset.tab : 'items';
}

function selectTab(name) {
  for (const b of document.querySelectorAll('#tabs button')) b.setAttribute('aria-selected', String(b.dataset.tab === name));
  for (const t of ['items', 'register', 'friends', 'templates']) $('tab-' + t).hidden = t !== name;
  if (name === 'friends') busy(null, '', loadFriends);
  if (name === 'templates') busy(null, '', loadTemplates);
}

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  state.tab = tab || null;
  return state.tab;
}

async function refreshContext() {
  const tab = await activeTab().catch(() => null);
  const ad = adapter();
  const url = tab && tab.url;
  const box = $('context');
  const sell = !!url && ad.isSellPage(url);
  let text = '';
  if (sell) text = '出品画面が開いています。商品を選んで「出品画面に入力」を押してください。';
  else if (url && ad.isEditPage && ad.isEditPage(url)) text = isOwner() ? '商品の編集画面が開いています。「登録」タブの「このページを読み取る」で、いちばん正確に取り込めます。' : '';
  else if (url && ad.isListingsPage && ad.isListingsPage(url)) text = isOwner() ? '出品した商品の一覧が開いています。「登録」タブの「一覧の商品をまとめて登録する」で、まだ登録していない商品をまとめて登録できます。' : '';
  else if (url && ad.isItemPage(url)) text = isOwner() ? '商品ページが開いています。自分の出品なら「登録」タブの「このページを読み取る」で取り込めます（編集画面からだと、より正確です）。' : '';
  box.hidden = !text;
  box.textContent = text;
  // 選ぶ画面（商品の状態・カテゴリー）：開いている商品と同じものに印を付けるボタン（押して選ぶのは本人）
  const kind = state.editor && url && ad.choicePageOf ? ad.choicePageOf(url) : '';
  const cur = kind ? state.editor.read() : null;
  const want = kind === 'condition' ? cur.condition : kind === 'category' ? cur.category : '';
  if (want && want.length) {
    const label = kind === 'condition' ? '商品の状態' : 'カテゴリー';
    const shown = Array.isArray(want) ? want.join(' > ') : want;
    box.hidden = false;
    box.textContent = `${label}を選ぶ画面です。コピー元は「${shown}」です。` + (kind === 'category' ? '1段ずつ選ぶので、次の画面に進んだら、もう一度押してください。' : '');
    const btn = h('button', { class: 'ghost', onclick: () => markChoice(btn, kind, want) }, '選ぶものに印を付ける');
    box.append(btn);
  }
  if (state.editor) state.editor.setFillEnabled(sell);
}

async function markChoice(btn, kind, want) {
  await busy(btn, '印を付けています…', async () => {
    const tab = await activeTab();
    const ad = adapter();
    if (!tab || ad.choicePageOf(tab.url) !== kind) throw new Error('選ぶ画面を開いてから押してください。');
    const overrides = await settings.overrides();
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ad.pageFiles });
    const [res] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: (g, k, w, ov) => globalThis[g].markChoice(document, k, w, ov),
      args: [ad.pageGlobal, kind, want, overrides],
    });
    const r = (res && res.result) || { found: false };
    if (r.found) setStatus(`「${r.name}」に赤い印を付けました。その行を押して選んでください。`, 'ok');
    else setStatus('この画面には、コピー元と同じ名前が見つかりませんでした。画面の中から近いものを選んでください（カテゴリーは、上の検索も使えます）。', 'err');
  });
}

// ---------------------------------------------------------------- はじめ

async function init() {
  $('ver').textContent = 'v' + chrome.runtime.getManifest().version;
  $('appName').textContent = CFG.appName;
  const s = await settings.get();
  state.platform = FrimaPlatforms[s.platform] && FrimaPlatforms[s.platform].enabled ? s.platform : 'mercari';
  renderPlatforms();

  const conn = await settings.connection();
  if (!conn.url || !conn.anonKey) {
    setStatus('はじめに、設定画面で接続先（Supabase）を入れてください。', 'err');
    showLogin();
    return;
  }
  if (await supa.getSession()) {
    await busy(null, '', async () => {
      await supa.validToken();
      await showMain();
    });
    if (!(await supa.getSession())) showLogin();
  } else showLogin();
}

$('openOptions').addEventListener('click', (e) => {
  e.preventDefault();
  chrome.runtime.openOptionsPage();
});
$('sendCode').addEventListener('click', sendCode);
$('verify').addEventListener('click', verify);
$('code').addEventListener('keydown', (e) => e.key === 'Enter' && verify());
$('google').addEventListener('click', google);
$('logout').addEventListener('click', async (e) => {
  e.preventDefault();
  await supa.logout();
  setStatus('ログアウトしました', 'ok');
  showLogin();
});
$('library').addEventListener('change', async (e) => {
  state.library = state.libraries.find((l) => l.library_id === e.target.value) || null;
  await settings.save({ libraryId: state.library ? state.library.library_id : '' });
  await busy(null, '', onLibraryChanged);
});
$('search').addEventListener('input', renderList);
for (const b of document.querySelectorAll('#tabs button')) b.addEventListener('click', () => selectTab(b.dataset.tab));
$('readPage').addEventListener('click', readPage);
$('bulkRegister').addEventListener('click', bulkRegister);
$('bulkStop').addEventListener('click', () => {
  state.bulkStop = true;
  $('bulkStop').hidden = true;
  setStatus('今の1件が終わったら止めます。', 'ok');
});
$('addTemplate').addEventListener('click', addTemplate);

chrome.tabs.onActivated.addListener(() => refreshContext());
chrome.tabs.onUpdated.addListener((id, info) => {
  if (info.url || info.status === 'complete') refreshContext();
});
chrome.storage.onChanged.addListener((changes) => {
  if (changes.settings && $('main').hidden && !$('login').hidden) {
    const a = changes.settings.oldValue || {};
    const b = changes.settings.newValue || {};
    if (a.supabaseUrl !== b.supabaseUrl || a.supabaseAnonKey !== b.supabaseAnonKey) init();
  }
});

init();
