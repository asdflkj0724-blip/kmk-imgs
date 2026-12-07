/*
 * Supabase とつなぐ道具（ログイン・データ・写真）。外部ライブラリは使わず fetch だけで書く。
 * - ログイン：メールに届く6桁のコード、または Google
 * - ログイン情報は chrome.storage.local に保存し、期限が近づくと自動で更新する
 * - データの読み書きは、データベースの決まり（RLS）で守られている（持ち主・登録されたスタッフだけ）
 */
(function (root) {
  'use strict';

  class SupaError extends Error {
    constructor(message, status, body) {
      super(message);
      this.status = status || 0;
      this.body = body || null;
    }
  }

  function chromeStorage() {
    if (typeof chrome === 'undefined' || !chrome.storage) return null;
    return {
      get: async (k) => (await chrome.storage.local.get(k))[k],
      set: (k, v) => chrome.storage.local.set({ [k]: v }),
      remove: (k) => chrome.storage.local.remove(k),
    };
  }

  /** Supabase のエラーを、画面に出せる日本語にする */
  function messageFor(status, body) {
    const raw = (body && (body.msg || body.message || body.error_description || body.error)) || '';
    if (/raise_exception|P0001/.test((body && body.code) || '') && body.message) return body.message;
    if (/Token has expired or is invalid|otp_expired/i.test(raw)) return 'コードが正しくないか、期限が切れています。もう一度コードを送ってください。';
    if (/rate limit|too many|security purposes/i.test(raw)) return '短い時間に何度も送ったため、少し待ってからお試しください。';
    if (/invalid.*email|unable to validate email/i.test(raw)) return 'メールアドレスの形が正しくありません。';
    if (/Signups not allowed/i.test(raw)) return 'このメールアドレスは登録されていません。持ち主に、スタッフとして登録してもらってください。';
    if (/row-level security|permission denied/i.test(raw)) return 'この操作をする権限がありません。';
    if (/Payload too large|exceeded the maximum allowed size/i.test(raw)) return '写真が大きすぎます（1枚2MBまで）。';
    if (status === 401) return 'ログインの期限が切れました。もう一度ログインしてください。';
    if (status === 0) return 'サーバーにつながりませんでした。インターネットの接続を確認してください。';
    if (status >= 500) return 'サーバーでエラーが起きました。少し待ってからもう一度お試しください。';
    return raw ? `エラーが起きました：${raw}` : `エラーが起きました（${status}）`;
  }

  function sessionFrom(body, now) {
    if (!body || !body.access_token) return null;
    const expiresAt = Number(body.expires_at) || Math.floor(now() / 1000) + (Number(body.expires_in) || 3600);
    const user = body.user || {};
    return {
      accessToken: body.access_token,
      refreshToken: body.refresh_token || '',
      expiresAt,
      userId: user.id || '',
      email: user.email || '',
    };
  }

  /** Google ログインの戻り先 URL（#access_token=…）からログイン情報を取り出す */
  function sessionFromRedirect(url, now) {
    now = now || (() => Date.now());
    let hash = '';
    try {
      hash = new URL(url).hash.replace(/^#/, '');
    } catch (e) {
      return null;
    }
    const p = new URLSearchParams(hash);
    if (p.get('error')) throw new SupaError(p.get('error_description') || p.get('error'), 400);
    const token = p.get('access_token');
    if (!token) return null;
    let claims = {};
    try {
      const b64 = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      const bin = typeof atob === 'function' ? atob(b64) : Buffer.from(b64, 'base64').toString('binary');
      claims = JSON.parse(decodeURIComponent(escape(bin)));
    } catch (e) {}
    return sessionFrom(
      {
        access_token: token,
        refresh_token: p.get('refresh_token'),
        expires_at: p.get('expires_at'),
        expires_in: p.get('expires_in'),
        user: { id: claims.sub || '', email: claims.email || '' },
      },
      now
    );
  }

  /** PostgREST の絞り込み（{ id: 'eq.xxx' }）を URL の後ろにつける形にする */
  function query(params) {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params || {})) if (v !== undefined && v !== null) q.append(k, String(v));
    const s = q.toString();
    return s ? '?' + s : '';
  }

  function encodePath(path) {
    return String(path).split('/').map(encodeURIComponent).join('/');
  }

  function createSupa(deps) {
    deps = deps || {};
    const storage = deps.storage || chromeStorage();
    const fetchImpl = deps.fetch || ((...a) => fetch(...a));
    const now = deps.now || (() => Date.now());
    const getConfig = deps.getConfig; // () => Promise<{ url, anonKey }>
    if (!storage) throw new Error('storage がありません');
    if (!getConfig) throw new Error('getConfig がありません');

    async function cfg() {
      const c = await getConfig();
      if (!c || !c.url || !c.anonKey) throw new SupaError('接続先が設定されていません。設定画面で「接続先」を入れてください。', 0);
      return { url: c.url.replace(/\/+$/, ''), anonKey: c.anonKey };
    }

    async function send(path, opts, token) {
      const c = await cfg();
      const headers = Object.assign({ apikey: c.anonKey }, opts.headers || {});
      headers.authorization = 'Bearer ' + (token || c.anonKey);
      let body = opts.body;
      if (body !== undefined && !(body instanceof Blob) && typeof body !== 'string') {
        headers['content-type'] = 'application/json';
        body = JSON.stringify(body);
      }
      try {
        return await fetchImpl(c.url + path, { method: opts.method || 'GET', headers, body });
      } catch (e) {
        throw new SupaError(messageFor(0), 0);
      }
    }

    async function readBody(res) {
      const text = await res.text().catch(() => '');
      if (!text) return null;
      try {
        return JSON.parse(text);
      } catch (e) {
        return { message: text };
      }
    }

    async function getSession() {
      return (await storage.get('session')) || null;
    }
    async function setSession(s) {
      if (!s) return storage.remove('session');
      return storage.set('session', s);
    }

    // ---- ログイン ----
    async function sendCode(email) {
      const res = await send('/auth/v1/otp', { method: 'POST', body: { email: String(email).trim(), create_user: true } });
      if (!res.ok) {
        const b = await readBody(res);
        throw new SupaError(messageFor(res.status, b), res.status, b);
      }
    }

    async function verifyCode(email, code) {
      const res = await send('/auth/v1/verify', {
        method: 'POST',
        body: { type: 'email', email: String(email).trim(), token: String(code).replace(/\s/g, '') },
      });
      const b = await readBody(res);
      const s = res.ok && sessionFrom(b, now);
      if (!s) throw new SupaError(messageFor(res.status, b), res.status, b);
      await setSession(s);
      return s;
    }

    async function googleUrl(redirectTo) {
      const c = await cfg();
      return `${c.url}/auth/v1/authorize${query({ provider: 'google', redirect_to: redirectTo })}`;
    }

    async function finishRedirect(url) {
      const s = sessionFromRedirect(url, now);
      if (!s) throw new SupaError('ログインできませんでした。もう一度お試しください。', 400);
      await setSession(s);
      return s;
    }

    async function refresh() {
      const s = await getSession();
      if (!s || !s.refreshToken) throw new SupaError(messageFor(401), 401);
      const res = await send('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: s.refreshToken } });
      const b = await readBody(res);
      const next = res.ok && sessionFrom(b, now);
      if (!next) {
        if (res.status >= 400 && res.status < 500) await setSession(null);
        throw new SupaError(messageFor(401), 401, b);
      }
      next.userId = next.userId || s.userId;
      next.email = next.email || s.email;
      await setSession(next);
      return next;
    }

    async function validToken() {
      let s = await getSession();
      if (!s || !s.accessToken) throw new SupaError('ログインしていません。', 401);
      if (s.expiresAt && s.expiresAt * 1000 - now() < 60_000) s = await refresh();
      return s.accessToken;
    }

    async function logout() {
      const s = await getSession();
      await setSession(null);
      if (s && s.accessToken) send('/auth/v1/logout', { method: 'POST' }, s.accessToken).catch(() => {});
    }

    /** ログインが必要な通信。401 のときは1回だけ更新してやり直す */
    async function authed(path, opts) {
      opts = opts || {};
      let res = await send(path, opts, await validToken());
      if (res.status === 401) res = await send(path, opts, (await refresh()).accessToken);
      return res;
    }

    async function json(path, opts) {
      const res = await authed(path, opts);
      const b = await readBody(res);
      if (!res.ok) throw new SupaError(messageFor(res.status, b), res.status, b);
      return b;
    }

    // ---- データ（PostgREST） ----
    const db = {
      select: (table, params) => json(`/rest/v1/${table}${query(params)}`),
      insert: (table, rows) =>
        json(`/rest/v1/${table}`, { method: 'POST', body: rows, headers: { prefer: 'return=representation' } }),
      update: (table, filter, patch) =>
        json(`/rest/v1/${table}${query(filter)}`, { method: 'PATCH', body: patch, headers: { prefer: 'return=representation' } }),
      remove: (table, filter) => json(`/rest/v1/${table}${query(filter)}`, { method: 'DELETE', headers: { prefer: 'return=minimal' } }),
      rpc: (fn, args) => json(`/rest/v1/rpc/${fn}`, { method: 'POST', body: args || {} }),
    };

    // ---- 写真（Storage） ----
    const files = {
      upload: async (bucket, path, blob) => {
        const res = await authed(`/storage/v1/object/${bucket}/${encodePath(path)}`, {
          method: 'POST',
          body: blob,
          headers: { 'content-type': blob.type || 'image/jpeg', 'x-upsert': 'true', 'cache-control': '3600' },
        });
        if (!res.ok) {
          const b = await readBody(res);
          throw new SupaError(messageFor(res.status, b), res.status, b);
        }
        return path;
      },
      download: async (bucket, path) => {
        const res = await authed(`/storage/v1/object/authenticated/${bucket}/${encodePath(path)}`);
        if (!res.ok) {
          const b = await readBody(res);
          throw new SupaError(messageFor(res.status, b), res.status, b);
        }
        return res.blob();
      },
      /** 一定時間だけ見られる URL（一覧の小さな写真用） */
      signedUrls: async (bucket, paths, expiresIn) => {
        if (!paths.length) return [];
        const c = await cfg();
        const list = await json(`/storage/v1/object/sign/${bucket}`, { method: 'POST', body: { expiresIn: expiresIn || 3600, paths } });
        return (list || []).map((x) => (x && x.signedURL ? c.url + '/storage/v1' + x.signedURL : ''));
      },
      remove: (bucket, paths) =>
        paths.length ? json(`/storage/v1/object/${bucket}`, { method: 'DELETE', body: { prefixes: paths } }) : Promise.resolve([]),
    };

    return { getSession, setSession, sendCode, verifyCode, googleUrl, finishRedirect, refresh, validToken, logout, db, files };
  }

  const api = { createSupa, SupaError, messageFor, sessionFromRedirect, query };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.FrimaSupa = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
