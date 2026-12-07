'use strict';

const $ = (id) => document.getElementById(id);
const settings = FrimaSettings.createSettings();

function setStatus(text, ok) {
  const el = $('status');
  el.hidden = !text;
  el.textContent = text;
  el.className = 'status ' + (ok ? 'ok' : 'err');
}

async function load() {
  const s = await settings.get();
  $('url').value = s.supabaseUrl || '';
  $('key').value = s.supabaseAnonKey || '';
  $('overrides').value = s.fieldOverrides || '';
  if (!s.supabaseUrl && FrimaConfig.supabaseUrl) $('url').placeholder = `${FrimaConfig.supabaseUrl}（はじめから入っています）`;
  $('redirect').textContent = chrome.identity ? chrome.identity.getRedirectURL() : '';
}

$('save').addEventListener('click', async () => {
  const url = FrimaSettings.cleanUrl($('url').value);
  const key = $('key').value.trim();
  if (url === null) return setStatus('Project URL は https:// で始まる URL を入れてください', false);
  if (key && !/^[\w.-]{20,}$/.test(key)) return setStatus('anon key の形が正しくありません', false);
  await settings.save({ supabaseUrl: url, supabaseAnonKey: key });
  setStatus('保存しました。サイドパネルを開き直してください。', true);
});

$('saveOverrides').addEventListener('click', async () => {
  try {
    FrimaSettings.parseOverrides($('overrides').value);
  } catch (e) {
    return setStatus('JSON を読めませんでした：' + e.message, false);
  }
  await settings.save({ fieldOverrides: $('overrides').value.trim() });
  setStatus('上書きを保存しました', true);
});

load();
