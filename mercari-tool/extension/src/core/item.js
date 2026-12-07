/*
 * 出品データの形（販売先に関係しない共通の形）と、データベースの行との行き来。
 * 販売先ごとの決まり（文字数・選べる値）は platforms/<販売先>/adapter.js にある。
 */
(function (root) {
  'use strict';

  /** 画面とデータベースの列の対応 */
  const COLUMNS = {
    title: 'title',
    description: 'description',
    category: 'category',
    brand: 'brand',
    condition: 'condition',
    shippingPayer: 'shipping_payer',
    shippingMethod: 'shipping_method',
    shipFrom: 'ship_from',
    daysToShip: 'days_to_ship',
    price: 'price',
    imagePaths: 'image_paths',
    sourceUrl: 'source_url',
    note: 'note',
    manageNo: 'manage_no',
    platform: 'platform',
  };

  function str(v, max) {
    const s = v === null || v === undefined ? '' : String(v);
    return max ? s.slice(0, max) : s;
  }

  /** 価格の文字（「¥3,000」「３０００円」など）を整数にする。読めなければ null */
  function toPrice(v) {
    if (v === null || v === undefined || v === '') return null;
    const s = String(v).normalize('NFKC').replace(/[¥,\s円]/g, '');
    if (!/^\d+$/.test(s)) return null;
    const n = Number(s);
    return Number.isSafeInteger(n) ? n : null;
  }

  function toCategory(v) {
    if (Array.isArray(v)) return v.map((x) => str(x).trim()).filter(Boolean).slice(0, 6);
    return str(v)
      .split(/\s*[>＞]\s*/) // 「ニット/セーター」のように / を含む名前があるので、区切りは > だけ
      .map((x) => x.trim())
      .filter(Boolean)
      .slice(0, 6);
  }

  /** どこから来た値でも、出品データの形にそろえる */
  function normalize(x) {
    x = x || {};
    return {
      id: x.id || null,
      libraryId: x.libraryId || x.library_id || null,
      platform: x.platform || 'mercari',
      title: str(x.title, 200).trim(),
      description: str(x.description, 5000).replace(/\r\n/g, '\n').trim(),
      category: toCategory(x.category),
      brand: str(x.brand, 100).trim(),
      condition: str(x.condition, 50).trim(),
      shippingPayer: str(x.shippingPayer ?? x.shipping_payer, 50).trim(),
      shippingMethod: str(x.shippingMethod ?? x.shipping_method, 80).trim(),
      shipFrom: str(x.shipFrom ?? x.ship_from, 20).trim(),
      daysToShip: str(x.daysToShip ?? x.days_to_ship, 30).trim(),
      price: toPrice(x.price),
      imagePaths: Array.isArray(x.imagePaths || x.image_paths) ? (x.imagePaths || x.image_paths).slice(0, 20) : [],
      sourceUrl: str(x.sourceUrl ?? x.source_url, 500).trim(),
      note: str(x.note, 1000).trim(),
      manageNo: str(x.manageNo ?? x.manage_no, 20).trim(),
      updatedAt: x.updatedAt || x.updated_at || null,
    };
  }

  function fromRow(row) {
    return normalize(row);
  }

  /** データベースに入れる形（id・library_id 以外） */
  function toRow(item) {
    const it = normalize(item);
    const row = {};
    for (const [k, col] of Object.entries(COLUMNS)) row[col] = it[k];
    return row;
  }

  /**
   * 出品するときの形：管理番号があれば、商品名の最後に「 A001」、説明の最後に「管理番号：A001」を付ける
   * （もう付いていれば、もう一度は付けない）
   */
  function forListing(item) {
    const it = normalize(item);
    const no = it.manageNo;
    if (!no) return it;
    if (!it.title.endsWith(no)) it.title = it.title ? `${it.title} ${no}` : no;
    if (!it.description.includes(no)) it.description = it.description ? `${it.description}\n\n管理番号：${no}` : `管理番号：${no}`;
    return it;
  }

  /**
   * 次の管理番号の案。今までの番号のうち、最後が数字のもので一番大きいものに1を足す（桁数はそろえる）
   * 例：['A001', 'A007', 'B002'] → 'A008'。まだなければ '001'
   */
  function nextManageNo(list) {
    let best = null;
    for (const v of list || []) {
      const m = String(v || '').trim().match(/^(.*?)(\d+)$/);
      if (!m) continue;
      const n = Number(m[2]);
      if (!best || n > best.n) best = { prefix: m[1], n, width: m[2].length };
    }
    if (!best) return '001';
    return best.prefix + String(best.n + 1).padStart(best.width, '0');
  }

  /** 「全部まとめてコピー」の文章（管理番号を付けた形） */
  function copyText(item, fields) {
    const it = forListing(item);
    return fields
      .filter((f) => !f.noCopyAll)
      .map((f) => {
        const v = displayValue(it, f.key);
        return v ? `【${f.label}】\n${v}` : '';
      })
      .filter(Boolean)
      .join('\n\n');
  }

  function displayValue(it, key) {
    const v = it[key];
    if (key === 'category') return (v || []).join(' > ');
    if (key === 'price') return v === null || v === undefined ? '' : String(v);
    return v || '';
  }

  /** 説明文の最後に定型文を足す（同じ文がすでにあれば足さない） */
  function appendTemplate(description, body) {
    const d = str(description).trimEnd();
    const b = str(body).trim();
    if (!b || d.includes(b)) return d;
    return d ? `${d}\n\n${b}` : b;
  }

  /** 検索：商品名・説明・ブランド・メモに、空白で区切った言葉がすべて入っているもの */
  function matches(item, q) {
    const words = str(q).normalize('NFKC').toLowerCase().split(/[\s　]+/).filter(Boolean);
    if (!words.length) return true;
    const hay = [item.title, item.description, item.brand, item.note, (item.category || []).join(' ')]
      .join(' ')
      .normalize('NFKC')
      .toLowerCase();
    return words.every((w) => hay.includes(w));
  }

  const api = { COLUMNS, normalize, fromRow, toRow, toPrice, toCategory, forListing, nextManageNo, copyText, displayValue, appendTemplate, matches };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.FrimaItem = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
