/*
 * 月額（サブスク）の表示と、支払い画面のURL。
 * 使えるかどうかの本当の判定はデータベース（has_access）が行う。ここは画面に出すためだけ。
 */
(function (root) {
  'use strict';

  const DAY = 24 * 60 * 60 * 1000;

  function md(iso) {
    const d = new Date(iso);
    return `${d.getMonth() + 1}月${d.getDate()}日`;
  }

  /**
   * データベースの my_access() の結果を、画面に出す形にする
   * 戻り値：{ ok, kind: 'trial'|'paid'|'free'|'failed'|'ended', label, canManage }
   */
  function describe(access, nowMs) {
    const a = access || {};
    const now = a.server_now ? Date.parse(a.server_now) : nowMs || Date.now();
    const status = a.status || 'none';
    const trialEnd = a.trial_ends_at ? Date.parse(a.trial_ends_at) : 0;
    const paid = status === 'active' || status === 'trialing';
    const canManage = !!(a.status && !['none', 'free'].includes(status));
    if (status === 'free' && a.has_access) return { ok: true, kind: 'free', label: 'ご利用中', canManage: false };
    if (paid && a.has_access) {
      const label = a.current_period_end ? `ご利用中（次の更新：${md(a.current_period_end)}）` : 'ご利用中';
      return { ok: true, kind: 'paid', label, canManage };
    }
    if (a.has_access && trialEnd > now) {
      const left = Math.max(1, Math.ceil((trialEnd - now) / DAY));
      return { ok: true, kind: 'trial', label: `無料お試し中：あと${left}日（${md(a.trial_ends_at)}まで）`, canManage };
    }
    if (a.has_access) return { ok: true, kind: 'paid', label: 'ご利用中', canManage };
    if (status === 'past_due' || status === 'unpaid' || status === 'incomplete') {
      return { ok: false, kind: 'failed', label: 'お支払いができていません。カードを確かめてください', canManage };
    }
    if (paid || status === 'canceled' || status === 'incomplete_expired') {
      return { ok: false, kind: 'ended', label: 'ご利用期間が終わっています', canManage };
    }
    return { ok: false, kind: 'ended', label: '無料お試し（3日間）が終わりました', canManage };
  }

  function withParams(base, params) {
    if (!base || !/^https:\/\//.test(base)) return '';
    const u = new URL(base);
    for (const [k, v] of Object.entries(params)) if (v) u.searchParams.set(k, v);
    return u.toString();
  }

  /** Stripe の支払いリンク。誰の支払いかが分かるよう、ログインしている人の ID を付ける */
  function paymentUrl(base, session) {
    const s = session || {};
    return withParams(base, { client_reference_id: s.userId, prefilled_email: s.email });
  }

  /** お客さん用の管理画面（カードの変更・解約） */
  function portalUrl(base, session) {
    return withParams(base, { prefilled_email: (session || {}).email });
  }

  const api = { describe, paymentUrl, portalUrl };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.FrimaBilling = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
