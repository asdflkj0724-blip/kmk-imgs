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
  access: null, // 月額の状態（my_access の結果）
};

const adapter = () => FrimaPlatforms[state.platform] || FrimaPlatforms.mercari;
/** 招待できる友達の数（データベースの max_friends と同じ） */
const MAX_FRIENDS = 3;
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
    // 使っている途中でお試しや支払いの期間が終わったとき
    else if (state.access && e && (e.status === 403 || /ご利用期間/.test(e.message || ''))) loadAccess().catch(() => {});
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
  if (!(await loadAccess())) return;
  await Promise.all([loadLibraries(), loadTemplates()]);
}

// ---------------------------------------------------------------- 月額

/** 自分の月額の状態を読み、画面に出す。使えるなら true */
async function loadAccess() {
  state.access = await lib.access();
  const info = state.access ? FrimaBilling.describe(state.access) : null;
  const ok = !info || info.ok; // 月額の仕組みを入れていないときは、そのまま使える
  const canPay = !!CFG.paymentLinkUrl;
  const canManage = !!(info && info.canManage && CFG.customerPortalUrl);
  $('plan').hidden = !info || !info.ok;
  if (info && info.ok) {
    $('plan').className = 'plan small ' + info.kind;
    $('planLabel').textContent = info.label;
    $('planPay').hidden = !(info.kind === 'trial' && canPay);
    $('planManage').hidden = !canManage;
  }
  $('paywall').hidden = ok;
  $('workspace').hidden = !ok;
  if (!ok) {
    $('paywallTitle').textContent = info.label;
    $('pay').disabled = !canPay;
    $('pay').textContent = canPay ? 'お支払い（月額）に進む' : 'お支払いの準備中です（作者にお問い合わせください）';
    $('manage').hidden = !canManage;
  }
  return ok;
}

function openPayment(e) {
  if (e) e.preventDefault();
  const url = FrimaBilling.paymentUrl(CFG.paymentLinkUrl, state.session);
  if (!url) return setStatus('お支払いの準備中です。作者にお問い合わせください。', 'err');
  chrome.tabs.create({ url });
  setStatus('お支払いの画面を開きました。済んだら「お支払いが済んだので、確かめる」を押してください（反映まで少しかかることがあります）。', 'ok');
}

function openPortal(e) {
  if (e) e.preventDefault();
  const url = FrimaBilling.portalUrl(CFG.customerPortalUrl, state.session);
  if (url) chrome.tabs.create({ url });
}

async function recheck() {
  await busy($('recheck'), '確かめています…', async () => {
    if (await loadAccess()) {
      setStatus('お支払いを確かめました。ありがとうございます。', 'ok');
      await Promise.all([loadLibraries(), loadTemplates()]);
    } else {
      setStatus('まだお支払いが確かめられません。少し待ってから、もう一度押してください。', 'err');
    }
  });
}

async function loadLibraries() {
  state.libraries = await lib.myLibraries();
  const saved = (await settings.get()).libraryId;
  state.library = state.libraries.find((l) => l.library_id === saved) || state.libraries[0] || null;
  const sel = $('library');
  sel.textContent = '';
  for (const l of state.libraries) {
    const name = l.role === 'owner' ? 'マイライブラリ（自分）' : `${l.owner_name || l.owner_email || '友達'} さんのライブラリ`;
    sel.append(h('option', { value: l.library_id }, name));
  }
  if (state.library) sel.value = state.library.library_id;
  await onLibraryChanged();
}

async function onLibraryChanged() {
  $('detail').hidden = true;
  $('itemList').hidden = false;
  document.querySelector('[data-tab=register]').hidden = !isOwner();
  $('ownerFriends').hidden = !isOwner();
  $('leave').hidden = isOwner() || !state.library;
  if (!isOwner() && currentTab() === 'register') selectTab('items');
  await loadItems();
  if (currentTab() === 'friends') loadFriends();
}

async function loadItems() {
  if (!state.library) return;
  state.items = await lib.listItems(state.library.library_id);
  const paths = state.items.map((x) => x.imagePaths[0]).filter((p) => p && !state.thumbs[p]);
  if (paths.length) {
    const urls = await lib.thumbs(paths).catch(() => []);
    paths.forEach((p, i) => (state.thumbs[p] = urls[i] || ''));
  }
  renderList();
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

// ---------------------------------------------------------------- 商品の詳細（持ち主：編集／友達：コピー出品）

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
      if (!confirm(`「${it.title}」を削除します。友達も使えなくなります。よろしいですか？`)) return;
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
      args: [ad.pageGlobal, item, images, overrides],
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
      if (!existing || !confirm(`「${existing.title}」を削除します。友達も使えなくなります。よろしいですか？`)) return;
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
        setStatus(existing ? '新しい内容に置き換えました。' : 'ライブラリに登録しました。友達も使えるようになりました。', 'ok');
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
    const images = [];
    for (let i = 0; i < r.images.length; i++) {
      $('readPage').textContent = `写真を取り込んでいます（${i + 1}/${r.images.length}）…`;
      try {
        const res2 = await fetch(r.images[i], { credentials: 'omit' });
        if (!res2.ok) throw new Error(String(res2.status));
        const blob = await FrimaImages.toJpeg(await res2.blob(), { maxPx: CFG.imageMaxPx });
        images.push({ blob, url: URL.createObjectURL(blob) });
      } catch (e) {
        console.warn('写真を取り込めませんでした', r.images[i], e);
      }
    }
    const missed = r.images.length - images.length;
    const item = I.normalize(Object.assign(r.item, { sourceUrl: ad.itemUrlOf(tab.url) || r.item.sourceUrl }));
    // 同じ商品ページをもう一度読み取ったときは、登録済みの内容を新しくする（同じ商品が2つにならないように）
    const existing = item.sourceUrl && state.items.find((x) => x.sourceUrl === item.sourceUrl);
    const got = `ページから読み取りました（写真${images.length}枚${missed ? `、取り込めなかった写真${missed}枚` : ''}）。`;
    await openRegister(
      Object.assign(item, existing ? { id: existing.id } : {}),
      images,
      existing ? got + 'この商品は登録済みです。「変更を保存する」で新しい内容に置き換えます。' : got + '内容を確かめてから登録してください。',
      existing || null
    );
  });
}

// ---------------------------------------------------------------- 友達

async function loadFriends() {
  if (!state.library || !isOwner()) return;
  const id = state.library.library_id;
  const [invites, members] = await Promise.all([lib.invites(id), lib.members(id)]);
  const inv = $('invites');
  inv.textContent = '';
  for (const x of invites)
    inv.append(
      h(
        'div',
        { class: 'line' },
        h('span', null, h('b', null, x.code), ` ${x.uses}/${x.max_uses}人・${when(x.expires_at)}まで`),
        h('span', null,
          h('button', { class: 'mini', type: 'button', onclick: () => copyText(x.code, '招待コード') }, 'コピー'),
          h('button', { class: 'mini', type: 'button', onclick: () => busy(null, '', async () => (await lib.revokeInvite(x.id), loadFriends())) }, '取り消す')
        )
      )
    );
  const mem = $('members');
  mem.textContent = '';
  const friends = members.filter((m) => m.role === 'friend');
  $('friendCount').textContent = `（${friends.length}／${MAX_FRIENDS}人）`;
  $('createInvite').disabled = friends.length >= MAX_FRIENDS;
  $('createInvite').title = friends.length >= MAX_FRIENDS ? '友達は3人までです。新しく招待するには1人外してください' : '';
  if (!friends.length) mem.append(h('p', { class: 'small muted' }, 'まだ誰も参加していません'));
  for (const m of friends)
    mem.append(
      h(
        'div',
        { class: 'line' },
        h('span', null, m.name || m.email),
        h(
          'button',
          {
            class: 'mini',
            type: 'button',
            onclick: () => {
              if (!confirm(`${m.email} さんを外します。よろしいですか？`)) return;
              busy(null, '', async () => (await lib.removeMember(id, m.userId), setStatus('外しました', 'ok'), loadFriends()));
            },
          },
          '外す'
        )
      )
    );
}

async function createInvite() {
  await busy($('createInvite'), '作っています…', async () => {
    const code = await lib.createInvite(1);
    await copyText(code, '招待コード');
    setStatus(`招待コード ${code} を作り、コピーしました。友達に伝えてください。`, 'ok');
    loadFriends();
  });
}

async function join() {
  await busy($('join'), '参加しています…', async () => {
    const libId = await lib.joinLibrary($('joinCode').value);
    $('joinCode').value = '';
    await settings.save({ libraryId: libId });
    await loadLibraries();
    setStatus('参加しました。「商品」タブから選んでコピー出品できます。', 'ok');
    selectTab('items');
  });
}

async function leave() {
  if (!state.library || isOwner()) return;
  if (!confirm('このライブラリから抜けます。もう一度入るには招待コードが必要です。よろしいですか？')) return;
  await busy($('leave'), '抜けています…', async () => {
    await lib.removeMember(state.library.library_id, state.session.userId);
    await settings.save({ libraryId: '' });
    await loadLibraries();
    setStatus('抜けました', 'ok');
  });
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
$('createInvite').addEventListener('click', createInvite);
$('join').addEventListener('click', join);
$('leave').addEventListener('click', leave);
$('addTemplate').addEventListener('click', addTemplate);
$('pay').addEventListener('click', openPayment);
$('planPay').addEventListener('click', openPayment);
$('manage').addEventListener('click', openPortal);
$('planManage').addEventListener('click', openPortal);
$('recheck').addEventListener('click', recheck);

// パネルに戻ってきたとき（支払いのあとなど）、月額の状態を読み直す
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState !== 'visible' || !state.access || $('main').hidden) return;
  const wasOk = !$('workspace').hidden;
  const ok = await loadAccess().catch(() => wasOk);
  if (ok && !wasOk) await busy(null, '', () => Promise.all([loadLibraries(), loadTemplates()]));
});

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
