/*
 * 写真の道具（拡張機能の画面の中で動く。サーバーは使わないので費用ゼロ）
 * - 長い辺を決めた大きさまで縮め（拡大はしない）、JPEG にする（無料枠の容量を節約）
 * - 1枚 2MB を超えるときは画質を下げて作り直す
 */
(function (root) {
  'use strict';

  const MAX_BYTES = 2 * 1024 * 1024;

  /** 縮めた後の大きさ（拡大はしない） */
  function fitSize(w, h, maxPx) {
    const scale = Math.min(1, maxPx / Math.max(w, h));
    return { w: Math.max(1, Math.round(w * scale)), h: Math.max(1, Math.round(h * scale)) };
  }

  async function toJpeg(blob, opts) {
    opts = opts || {};
    const maxPx = opts.maxPx || 1280;
    const bmp = await createImageBitmap(blob);
    try {
      const s = fitSize(bmp.width, bmp.height, maxPx);
      const canvas = new OffscreenCanvas(s.w, s.h);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff'; // 透明な部分は白にする
      ctx.fillRect(0, 0, s.w, s.h);
      ctx.drawImage(bmp, 0, 0, s.w, s.h);
      for (const q of [opts.quality || 0.85, 0.75, 0.6, 0.45]) {
        const out = await canvas.convertToBlob({ type: 'image/jpeg', quality: q });
        if (out.size <= MAX_BYTES) return out;
      }
      throw new Error('写真が大きすぎて小さくできませんでした');
    } finally {
      if (bmp.close) bmp.close();
    }
  }

  function bytesToBase64(bytes) {
    let bin = '';
    const CHUNK = 0x8000;
    for (let i = 0; i < bytes.length; i += CHUNK) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
    return btoa(bin);
  }

  async function blobToBase64(blob) {
    return bytesToBase64(new Uint8Array(await blob.arrayBuffer()));
  }

  /** 写真のファイル名（商品の目印_01.jpg …） */
  function fileName(base, index) {
    const safe = String(base || 'item').replace(/[^\w-]+/g, '').slice(0, 40) || 'item';
    return `${safe}_${String(index + 1).padStart(2, '0')}.jpg`;
  }

  const api = { MAX_BYTES, fitSize, toJpeg, bytesToBase64, blobToBase64, fileName };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.FrimaImages = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
