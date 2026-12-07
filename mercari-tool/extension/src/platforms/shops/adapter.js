/*
 * 販売先「メルカリShops」（準備中）。
 * Shops は公式の手段（CSV一括登録・公式API）で登録する予定のため、出品画面への入力は使わない。
 * ここに同じ形の部品を用意しておくと、画面の切り替えにそのまま出てくる。
 */
(function (root) {
  'use strict';

  const adapter = {
    id: 'shops',
    name: 'メルカリShops',
    enabled: false,
    comingSoon: '準備中です（CSV一括登録・公式APIでの登録を予定）',
    LIMITS: { titleMax: 130, descriptionMax: 3000, priceMin: 300, priceMax: 9999999, imagesMax: 20 },
    FIELDS: [],
    isSellPage: () => false,
    isItemPage: () => false,
    check: () => [],
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = adapter;
  root.FrimaPlatforms = root.FrimaPlatforms || {};
  root.FrimaPlatforms.shops = adapter;
})(typeof globalThis !== 'undefined' ? globalThis : this);
