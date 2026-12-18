/*
 * サーバー（管理画面と同じサイト）の API を呼ぶ小さな道具。
 * ポップアップ・設定画面・バックグラウンドのどれからでも使える（DOM を使わない）。
 * ログイン情報（トークン）は chrome.storage.local に保存し、期限が近ければ自動で更新する。
 */
(function (root) {
  'use strict';

  const DEFAULT_SETTINGS = {
    apiBase: 'http://localhost:3000',
    imageMaxPx: 1200,
    jpegQuality: 0.9,
    /** BUYMA に登録済みの配送方法の名前（ユーザーがコピーして貼った文字を、一言一句そのまま保存する） */
    shippingMethods: [],
    /** 最後に選んだ配送方法。変えるまで次の商品にも引き継ぐ */
    lastShipping: '',
    /** ブランドがわからない商品は、BUYMA で「ブランド指定なし」にする */
    noBrandIfUnknown: true,
    watermarkEnabled: false,
    watermarkText: '',
  };

  /** 貼り付けで付いた前後の改行だけを取る（中の文字・空白は変えない） */
  function cleanName(v) {
    return String(v == null ? '' : v).replace(/^[\r\n]+|[\r\n]+$/g, '');
  }

  class ApiError extends Error {
    constructor(message, status, body) {
      super(message);
      this.name = 'ApiError';
      this.status = status;
      this.body = body || null;
    }
  }

  function chromeStorage() {
    if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) return null;
    return {
      get: (key) => chrome.storage.local.get(key).then((o) => o[key]),
      set: (key, value) => chrome.storage.local.set({ [key]: value }),
      remove: (key) => chrome.storage.local.remove(key),
    };
  }

  function normalizeSettings(s) {
    const src = s || {};
    const out = {
      apiBase: String(src.apiBase || DEFAULT_SETTINGS.apiBase).trim().replace(/\/+$/, ''),
      imageMaxPx: src.imageMaxPx,
      jpegQuality: src.jpegQuality,
    };
    out.imageMaxPx = Math.min(4000, Math.max(300, Math.round(Number(out.imageMaxPx) || DEFAULT_SETTINGS.imageMaxPx)));
    // 配送方法：空のものと、まったく同じ名前の重複だけを除く（名前そのものは変えない）
    const list = Array.isArray(src.shippingMethods) ? src.shippingMethods : [];
    out.shippingMethods = [];
    for (const v of list) {
      const name = cleanName(v);
      if (name.trim() && name.length <= 200 && !out.shippingMethods.includes(name)) out.shippingMethods.push(name);
      if (out.shippingMethods.length >= 30) break;
    }
    const last = cleanName(src.lastShipping);
    out.lastShipping = out.shippingMethods.includes(last) ? last : '';
    // BUYMA で選ぶ配送方法（いくつでも）。前の版の1つだけの選択は引き継ぐ
    const chosen = Array.isArray(src.shippingChosen) ? src.shippingChosen.map(cleanName) : out.lastShipping ? [out.lastShipping] : [];
    out.shippingChosen = chosen.filter((n, k) => out.shippingMethods.includes(n) && chosen.indexOf(n) === k);
    // 一覧に出さない配送方法（×で消したもの）。BUYMA の画面に残っていても、拡張機能には出さない
    const hidden = Array.isArray(src.shippingHidden) ? src.shippingHidden.map(cleanName) : [];
    out.shippingHidden = hidden.filter((n, k) => n.trim() && n.length <= 200 && hidden.indexOf(n) === k).slice(0, 30);
    out.shippingHideInit = src.shippingHideInit === true;
    out.shippingChosen = out.shippingChosen.filter((n) => !out.shippingHidden.includes(n));
    out.noBrandIfUnknown = src.noBrandIfUnknown !== false;
    out.watermarkEnabled = src.watermarkEnabled === true;
    // 読み取りの前に、ページを下まで送って商品説明の画像を読み込む（オフなら、自分でスクロールしてから押す）
    out.autoScroll = src.autoScroll !== false;
    // 前回 BUYMA で選んだカテゴリ（案内に出す）
    out.lastCategory = String(src.lastCategory || '').slice(0, 120);
    // 画像の中の外国語（中国語など）を日本語に書き換える
    out.translateImageText = src.translateImageText !== false;
    out.watermarkText = String(src.watermarkText == null ? '' : src.watermarkText).replace(/[\r\n]+/g, ' ').slice(0, 40);
    // 販売価格＝仕入れ先の値段（円）＋この金額。一度入れたら次の商品でも使う。空（null）なら管理画面の計算方法
    const add = src.addJpy === '' || src.addJpy == null ? NaN : Number(src.addJpy);
    out.addJpy = Number.isFinite(add) && add >= 0 && add <= 1000000 ? Math.round(add) : null;
    // 販売価格の決め方：formula＝管理画面の設定の計算式、add＝表示価格（円）＋○円。
    // 前の版で金額だけ入れていた人は add として引き継ぐ
    out.priceMode = src.priceMode === 'add' || src.priceMode === 'formula' ? src.priceMode : out.addJpy != null ? 'add' : 'formula';
    // 販売価格の計算式（x＝表示価格の円。例：×1.3+2000）。前の版の「＋○円」は「+○」として引き継ぐ
    const expr = typeof src.priceExpr === 'string' ? src.priceExpr.replace(/[\r\n]+/g, ' ').trim().slice(0, 60) : '';
    out.priceExpr = expr || (out.addJpy != null ? `+${out.addJpy}` : '');
    // メルカリ：発送元の地域・発送までの日数・説明文の最後に付ける文・1枚目の左上のサイズ表示
    out.mercariFrom = typeof src.mercariFrom === 'string' ? src.mercariFrom.slice(0, 10) : '';
    out.mercariDays = ['1~2日で発送', '2~3日で発送', '4~7日で発送'].includes(src.mercariDays) ? src.mercariDays : '2~3日で発送';
    out.mercariFooter = typeof src.mercariFooter === 'string' ? src.mercariFooter.slice(0, 300) : '';
    out.mercariLabel = src.mercariLabel !== false;
    // メルカリに反映し終えたサイズ・カラー（商品ごと。新しい商品から50件まで残す）
    const done = src.mercariDone && typeof src.mercariDone === 'object' ? src.mercariDone : {};
    out.mercariDone = {};
    for (const k of Object.keys(done).slice(-50)) {
      if (Array.isArray(done[k])) out.mercariDone[String(k).slice(0, 200)] = done[k].map((x) => String(x).slice(0, 100)).slice(0, 100);
    }
    const q = Number(out.jpegQuality);
    out.jpegQuality = q > 0 && q <= 1 ? q : DEFAULT_SETTINGS.jpegQuality;
    return out;
  }

  function messageFor(status, body) {
    if (body && typeof body.error === 'string' && body.error) return body.error;
    if (status === 401) return 'ログインが切れました。設定画面から「ログインして連携する」をもう一度行ってください。';
    if (status === 402) return (body && body.allowance && body.allowance.reason) || '今月の上限に達しました。';
    if (status === 400) return '送った内容に問題がありました。';
    if (status >= 500) return 'サーバーでエラーが起きました。少し待ってからもう一度お試しください。';
    return `エラーが起きました（${status}）`;
  }

  function createApi(deps) {
    deps = deps || {};
    const storage = deps.storage || chromeStorage();
    const fetchImpl = deps.fetch || ((...a) => fetch(...a));
    const now = deps.now || (() => Date.now());
    if (!storage) throw new Error('storage がありません');

    async function getSettings() {
      return normalizeSettings(await storage.get('settings'));
    }
    async function saveSettings(s) {
      const merged = normalizeSettings(Object.assign({}, await storage.get('settings'), s));
      await storage.set('settings', merged);
      return merged;
    }
    async function getAuth() {
      return (await storage.get('auth')) || null;
    }
    async function setAuth(auth) {
      if (!auth) return storage.remove('auth');
      return storage.set('auth', {
        accessToken: auth.accessToken,
        refreshToken: auth.refreshToken,
        expiresAt: Number(auth.expiresAt) || 0,
        email: auth.email || '',
      });
    }
    async function logout() {
      await storage.remove('auth');
    }

    async function refresh() {
      const auth = await getAuth();
      if (!auth || !auth.refreshToken) throw new ApiError(messageFor(401), 401);
      const { apiBase } = await getSettings();
      let res;
      try {
        res = await fetchImpl(apiBase + '/api/ext/refresh', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ refreshToken: auth.refreshToken }),
        });
      } catch (e) {
        throw new ApiError('サーバーにつながりませんでした。設定画面のサーバーURLを確認してください。', 0);
      }
      const body = await res.json().catch(() => null);
      if (res.status === 402) {
        // 解約・支払い停止・お試し終了：サーバーが新しいトークンを出さないので、ログアウトして理由を見せる
        await logout();
        throw new ApiError((body && body.error) || messageFor(402), 402, body);
      }
      if (!res.ok || !body || !body.accessToken) {
        if (res.status === 401 || res.status === 400) await logout();
        throw new ApiError(messageFor(401), 401, body);
      }
      const next = Object.assign({}, auth, body);
      await setAuth(next);
      return next;
    }

    async function validToken() {
      let auth = await getAuth();
      if (!auth || !auth.accessToken) throw new ApiError('ログインしていません。設定画面から「ログインして連携する」を行ってください。', 401);
      if (auth.expiresAt && auth.expiresAt * 1000 - now() < 60_000) auth = await refresh();
      return auth.accessToken;
    }

    async function request(path, opts) {
      opts = opts || {};
      const { apiBase } = await getSettings();
      const send = async (token) => {
        const headers = { authorization: 'Bearer ' + token };
        if (opts.body !== undefined) headers['content-type'] = 'application/json';
        try {
          return await fetchImpl(apiBase + path, {
            method: opts.method || 'GET',
            headers,
            body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
          });
        } catch (e) {
          throw new ApiError('サーバーにつながりませんでした。設定画面のサーバーURLを確認してください。', 0);
        }
      };
      let res = await send(await validToken());
      if (res.status === 401) {
        const auth = await refresh(); // 1回だけ更新してやり直す
        res = await send(auth.accessToken);
      }
      const body = await res.json().catch(() => null);
      if (!res.ok) throw new ApiError(messageFor(res.status, body), res.status, body);
      return body;
    }

    return {
      getSettings,
      saveSettings,
      getAuth,
      setAuth,
      logout,
      refresh,
      request,
      me: () => request('/api/me'),
      generate: (product, templateId, instruction, priceExpr) =>
        request('/api/generate', {
          method: 'POST',
          body: {
            product,
            templateId: templateId || undefined,
            instruction: instruction || undefined,
            priceExpr: typeof priceExpr === 'string' && priceExpr.trim() ? priceExpr.trim().slice(0, 60) : undefined,
          },
        }),
      // どのサイトでも：ページの中身から AI が商品情報を抜き出す
      extract: (page) => request('/api/extract', { method: 'POST', body: { page } }),
      pickCategory: (input) => request('/api/category-pick', { method: 'POST', body: input }),
      imageText: (title, lines) => request('/api/image-text', { method: 'POST', body: { title, lines } }),
      vision: (imageBase64, mediaType, url) => request('/api/vision', { method: 'POST', body: { imageBase64, mediaType, url } }),
      // 在庫チェック：開いているページから読んだ在庫を送り、BUYMA に送る予定の在庫と前回との違いを受け取る（まだ BUYMA には送らない）
      stockCheck: (stock, register) => request('/api/stock/check', { method: 'POST', body: { stock, register: !!register } }),
      updateListing: (id, patch) => request('/api/listings/' + encodeURIComponent(id), { method: 'PATCH', body: patch }),
    };
  }

  const api = { createApi, ApiError, DEFAULT_SETTINGS, normalizeSettings };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.BuymaApi = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
