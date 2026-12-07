/*
 * 設定の保存と読み出し（chrome.storage.local）。
 * 接続先（Supabase）は config.js の値を使い、設定画面で入れた値があればそちらを優先する。
 */
(function (root) {
  'use strict';

  const DEFAULTS = { supabaseUrl: '', supabaseAnonKey: '', platform: 'mercari', fieldOverrides: '', libraryId: '' };

  function chromeStorage() {
    return {
      get: async (k) => (await chrome.storage.local.get(k))[k],
      set: (k, v) => chrome.storage.local.set({ [k]: v }),
      remove: (k) => chrome.storage.local.remove(k),
    };
  }

  /** 接続先の URL の形を確かめる（https のみ。ローカルの試験用だけ http を許す） */
  function cleanUrl(u) {
    const s = String(u || '').trim().replace(/\/+$/, '');
    if (!s) return '';
    try {
      const x = new URL(s);
      if (x.protocol === 'https:' || (x.protocol === 'http:' && /^(localhost|127\.0\.0\.1)$/.test(x.hostname))) return x.origin;
    } catch (e) {}
    return null;
  }

  /** 目印の上書き（JSON の文字）を読む。空なら null、壊れていればエラー */
  function parseOverrides(text) {
    const s = String(text || '').trim();
    if (!s) return null;
    const v = JSON.parse(s);
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('JSON の形が正しくありません（{ … } の形にしてください）');
    return v;
  }

  function createSettings(deps) {
    deps = deps || {};
    const storage = deps.storage || chromeStorage();
    const base = deps.config || root.FrimaConfig || {};

    async function get() {
      return Object.assign({}, DEFAULTS, (await storage.get('settings')) || {});
    }
    async function save(patch) {
      const next = Object.assign(await get(), patch);
      await storage.set('settings', next);
      return next;
    }
    async function connection() {
      const s = await get();
      return { url: s.supabaseUrl || base.supabaseUrl || '', anonKey: s.supabaseAnonKey || base.supabaseAnonKey || '' };
    }
    async function overrides() {
      try {
        return parseOverrides((await get()).fieldOverrides);
      } catch (e) {
        return null;
      }
    }
    return { get, save, connection, overrides, storage };
  }

  const api = { createSettings, cleanUrl, parseOverrides, DEFAULTS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.FrimaSettings = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
