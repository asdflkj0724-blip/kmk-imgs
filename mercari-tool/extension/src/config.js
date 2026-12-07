/*
 * 拡張機能の設定（配る前に、持ち主が1回だけ書き換える）
 *
 * supabaseUrl / supabaseAnonKey：Supabase の Settings → API に出ている値。
 *   anon キーは公開してよい値です（データはデータベースの決まり＝RLS で守られています）。
 *   ここに入れておくと、友達は設定なしで使えます。空のときは設定画面で入れられます。
 *
 * paymentLinkUrl / customerPortalUrl：Stripe の「支払いリンク」と「カスタマーポータル」のURL（docs/SETUP.md の 7）。
 *   どちらも公開してよい値です。空のときは「お支払いの準備中」と出ます。
 */
(function (root) {
  'use strict';
  const config = {
    appName: 'フリマコピー（仮）',
    supabaseUrl: '',
    supabaseAnonKey: '',
    /** 月額の支払いリンク（https://buy.stripe.com/...） */
    paymentLinkUrl: '',
    /** 支払いの管理・解約の画面（https://billing.stripe.com/p/login/...） */
    customerPortalUrl: '',
    /** 写真の長い辺の最大（ピクセル） */
    imageMaxPx: 1280,
    /** 使える販売先（並び順どおりに切り替えに出る） */
    platforms: ['mercari', 'shops'],
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = config;
  root.FrimaConfig = config;
})(typeof globalThis !== 'undefined' ? globalThis : this);
