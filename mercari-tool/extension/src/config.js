/*
 * 拡張機能の設定（配る前に、持ち主が1回だけ書き換える）
 *
 * supabaseUrl / supabaseAnonKey：Supabase の Settings → API に出ている値。
 *   anon キーは公開してよい値です（データはデータベースの決まり＝RLS で守られています）。
 *   ここに入れておくと、スタッフは設定なしで使えます。空のときは設定画面で入れられます。
 */
(function (root) {
  'use strict';
  const config = {
    appName: 'フリマコピー（仮）',
    supabaseUrl: '',
    supabaseAnonKey: '',
    /** 写真の長い辺の最大（ピクセル） */
    imageMaxPx: 1280,
    /** 使える販売先（並び順どおりに切り替えに出る） */
    platforms: ['mercari', 'shops'],
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = config;
  root.FrimaConfig = config;
})(typeof globalThis !== 'undefined' ? globalThis : this);
