/*
 * 販売先「メルカリ（個人）」の決まり。
 * 文字数・価格の範囲・選べる値・ページの見分け方・出品前チェックをここにまとめる。
 * メルカリの仕様が変わったら、まずこのファイル（と fields.js）を直す。
 */
(function (root) {
  'use strict';

  const LIMITS = {
    titleMax: 40, // 商品名（メルカリガイド：40文字まで）
    descriptionMax: 1000, // 商品の説明
    priceMin: 300,
    priceMax: 9999999,
    imagesMax: 20, // 要確認：実際の上限は出品画面で確かめる
  };

  const CONDITIONS = ['新品、未使用', '未使用に近い', '目立った傷や汚れなし', 'やや傷や汚れあり', '傷や汚れあり', '全体的に状態が悪い'];
  const SHIPPING_PAYERS = ['送料込み(出品者負担)', '着払い(購入者負担)'];
  const DAYS_TO_SHIP = ['1~2日で発送', '2~3日で発送', '4~7日で発送'];
  const SHIPPING_METHODS = [
    'らくらくメルカリ便',
    'ゆうゆうメルカリ便',
    '梱包・発送たのメル便',
    'エコメルカリ便',
    '未定',
    'ゆうメール',
    'レターパック',
    '普通郵便(定形、定形外)',
    'クロネコヤマト',
    'ゆうパック',
    'クリックポスト',
    'ゆうパケット',
  ];
  const PREFECTURES = (
    '北海道 青森県 岩手県 宮城県 秋田県 山形県 福島県 茨城県 栃木県 群馬県 埼玉県 千葉県 東京都 神奈川県 ' +
    '新潟県 富山県 石川県 福井県 山梨県 長野県 岐阜県 静岡県 愛知県 三重県 滋賀県 京都府 大阪府 兵庫県 奈良県 和歌山県 ' +
    '鳥取県 島根県 岡山県 広島県 山口県 徳島県 香川県 愛媛県 高知県 福岡県 佐賀県 長崎県 熊本県 大分県 宮崎県 鹿児島県 沖縄県'
  ).split(' ');

  /** 画面に出す項目（並び順もこのとおり）。kind で入力欄の種類を決める */
  const FIELDS = [
    { key: 'title', label: '商品名', kind: 'text', max: LIMITS.titleMax },
    { key: 'description', label: '商品の説明', kind: 'textarea', max: LIMITS.descriptionMax },
    { key: 'category', label: 'カテゴリー', kind: 'category' },
    { key: 'brand', label: 'ブランド', kind: 'text' },
    { key: 'condition', label: '商品の状態', kind: 'select', options: CONDITIONS },
    { key: 'shippingPayer', label: '配送料の負担', kind: 'select', options: SHIPPING_PAYERS },
    { key: 'shippingMethod', label: '配送の方法', kind: 'select', options: SHIPPING_METHODS },
    { key: 'shipFrom', label: '発送元の地域', kind: 'select', options: PREFECTURES },
    { key: 'daysToShip', label: '発送までの日数', kind: 'select', options: DAYS_TO_SHIP },
    { key: 'price', label: '販売価格', kind: 'number' },
    { key: 'manageNo', label: '管理番号', kind: 'text', max: 20, hint: '商品名と説明の最後に付きます（例：A001）。持ち主が決めます', noCopyAll: true },
  ];

  function parse(url) {
    try {
      const u = new URL(url);
      return u.protocol === 'https:' && u.hostname === 'jp.mercari.com' ? u : null;
    } catch (e) {
      return null;
    }
  }

  /** 出品画面（新しく出品する画面・下書きから出品する画面）。出品済みの「編集」画面は対象にしない */
  function isSellPage(url) {
    const u = parse(url);
    return !!u && /^\/sell\/(create|draft\/[^/]+)\/?$/.test(u.pathname);
  }

  /** 商品ページ（自分の出品を読み取る） */
  function isItemPage(url) {
    const u = parse(url);
    return !!u && /^\/item\/m\d{6,}\/?$/.test(u.pathname);
  }

  /** 出品済みの商品の「編集」画面（開けるのは出品した本人だけ。入力欄に今の内容が入っているので、いちばん正確に読める） */
  function isEditPage(url) {
    const u = parse(url);
    return !!u && /^\/sell\/edit\/m\d{6,}\/?$/.test(u.pathname);
  }

  /** 自分の出品の一覧（マイページの「出品した商品」） */
  function isListingsPage(url) {
    const u = parse(url);
    return !!u && /^\/mypage\/listings(\/|$)/.test(u.pathname);
  }

  /** 商品ID（m＋数字）から、編集画面の URL */
  function editUrlOf(id) {
    return /^m\d{6,}$/.test(id) ? `https://jp.mercari.com/sell/edit/${id}` : '';
  }

  /** 選ぶ画面（出品画面の「商品の状態」「カテゴリー」を押すと開く）なら、その種類。違えば '' */
  function choicePageOf(url) {
    const u = parse(url);
    if (!u) return '';
    if (/^\/sell\/conditions\/?$/.test(u.pathname)) return 'condition';
    if (/^\/sell\/categories\/?$/.test(u.pathname)) return 'category';
    return '';
  }

  /** 商品ページ・編集画面のどちらからでも、同じ商品なら同じ URL（商品ページの URL）にそろえる */
  function itemUrlOf(url) {
    const u = parse(url);
    const m = u && u.pathname.match(/^\/(?:item|sell\/edit)\/(m\d{6,})\/?$/);
    return m ? `https://jp.mercari.com/item/${m[1]}` : '';
  }

  /** 「手元にない商品」に当たりそうな言葉（メルカリは手元にない商品の出品を禁止） */
  const NOT_IN_HAND_WORDS = ['無在庫', '取り寄せ', '取寄せ', 'お取り寄せ', '予約販売', '予約商品', '在庫確認', '直送', '海外発送', '発送まで2週間', '入荷待ち'];

  /**
   * 出品前チェック。level：error＝このままでは出品できない／warning＝確認してほしい／info＝おすすめ
   */
  function check(raw, opts) {
    opts = opts || {};
    // 文字数は、管理番号を付けた形で数える
    const FI = root.FrimaItem || (typeof require === 'function' ? require('../../core/item.js') : null);
    const item = FI && raw ? FI.forListing(raw) : raw;
    const withNo = !!(raw && raw.manageNo);
    const issues = [];
    const add = (level, field, message) => issues.push({ level, field, message });
    const len = (s) => Array.from(s || '').length;

    if (!item.title) add('error', 'title', '商品名が空です。');
    else if (len(item.title) > LIMITS.titleMax) add('error', 'title', `商品名が${withNo ? '管理番号を入れて' : ''}${len(item.title)}文字です（${LIMITS.titleMax}文字まで）。`);
    if (!item.description) add('error', 'description', '商品の説明が空です。');
    else if (len(item.description) > LIMITS.descriptionMax)
      add('error', 'description', `商品の説明が${withNo ? '管理番号を入れて' : ''}${len(item.description)}文字です（${LIMITS.descriptionMax}文字まで）。`);
    if (item.price === null || item.price === undefined) add('error', 'price', '販売価格が入っていません。');
    else if (item.price < LIMITS.priceMin || item.price > LIMITS.priceMax)
      add('error', 'price', `販売価格は${LIMITS.priceMin}円〜${LIMITS.priceMax.toLocaleString('ja-JP')}円にしてください。`);
    if (item.condition && !CONDITIONS.includes(item.condition)) add('warning', 'condition', `商品の状態「${item.condition}」は選べる値にありません。`);
    if (!item.condition) add('warning', 'condition', '商品の状態が入っていません。出品画面で選んでください。');
    if (!item.category || !item.category.length) add('warning', 'category', 'カテゴリーが入っていません。出品画面で選んでください。');
    const text = `${item.title}\n${item.description}`;
    const hit = NOT_IN_HAND_WORDS.filter((w) => text.includes(w));
    if (hit.length)
      add('warning', 'description', `「${hit.join('」「')}」という言葉があります。メルカリでは手元にない商品は出品できません。手元にある商品か確かめてください。`);
    if (opts.imageCount === 0) add('warning', 'images', '写真がありません。出品画面で写真を足してください。');
    if (opts.imageCount > LIMITS.imagesMax) add('warning', 'images', `写真は${LIMITS.imagesMax}枚までです。上から${LIMITS.imagesMax}枚を使います。`);
    return issues;
  }

  const adapter = {
    id: 'mercari',
    name: 'メルカリ',
    enabled: true,
    LIMITS,
    FIELDS,
    CONDITIONS,
    SHIPPING_PAYERS,
    SHIPPING_METHODS,
    DAYS_TO_SHIP,
    PREFECTURES,
    isSellPage,
    isItemPage,
    isEditPage,
    isListingsPage,
    editUrlOf,
    choicePageOf,
    itemUrlOf,
    check,
    sellUrl: 'https://jp.mercari.com/sell/create',
    /** ページの中で動かすファイル（読み取り・入力）。順番どおりに入れる */
    pageFiles: ['src/core/form-tools.js', 'src/platforms/mercari/fields.js', 'src/platforms/mercari/page.js'],
    pageGlobal: 'FrimaMercariPage',
    imageHosts: ['https://static.mercdn.net/*'],
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = adapter;
  root.FrimaPlatforms = root.FrimaPlatforms || {};
  root.FrimaPlatforms.mercari = adapter;
})(typeof globalThis !== 'undefined' ? globalThis : this);
