// Supabase とつなぐ道具・ライブラリ操作のテスト（本物のサーバーは使わず、にせの応答で確かめる）
const { test } = require('node:test');
const assert = require('node:assert/strict');
global.FrimaItem = require('../extension/src/core/item.js');
const S = require('../extension/src/core/supa.js');
const L = require('../extension/src/core/library.js');

function memStorage() {
  const m = new Map();
  return { m, get: async (k) => m.get(k), set: async (k, v) => m.set(k, v), remove: async (k) => m.delete(k) };
}

/** にせのサーバー：handlers を順に見て、合うものの応答を返す。届いた通信は calls に残る */
function fakeServer(handlers) {
  const calls = [];
  const fetch = async (url, opts) => {
    const u = new URL(url);
    const call = { method: opts.method || 'GET', path: u.pathname + u.search, headers: opts.headers, body: opts.body };
    calls.push(call);
    for (const [m, re, fn] of handlers) {
      if (m === call.method && re.test(call.path)) {
        const [status, body] = await fn(call);
        const text = body === undefined ? '' : typeof body === 'string' ? body : JSON.stringify(body);
        return { ok: status < 300, status, text: async () => text, blob: async () => new Blob([text]) };
      }
    }
    return { ok: false, status: 404, text: async () => '{"message":"not found"}' };
  };
  return { fetch, calls };
}

const getConfig = async () => ({ url: 'https://p.supabase.co/', anonKey: 'anon' });
let clock = 1_000_000_000_000;
const now = () => clock;

test('メールのコードでログインし、期限が近づくと自動で更新する', async () => {
  const storage = memStorage();
  let n = 0;
  const srv = fakeServer([
    ['POST', /^\/auth\/v1\/otp$/, async () => [200, {}]],
    ['POST', /^\/auth\/v1\/verify$/, async (c) => {
      const b = JSON.parse(c.body);
      if (b.token !== '123456') return [403, { msg: 'Token has expired or is invalid' }];
      return [200, { access_token: 'A1', refresh_token: 'R1', expires_in: 3600, user: { id: 'u1', email: 'a@example.com' } }];
    }],
    ['POST', /^\/auth\/v1\/token\?grant_type=refresh_token$/, async (c) => {
      assert.equal(JSON.parse(c.body).refresh_token, 'R1');
      return [200, { access_token: 'A2', refresh_token: 'R2', expires_in: 3600, user: { id: 'u1' } }];
    }],
    ['GET', /^\/rest\/v1\/items/, async (c) => (n++, [200, [{ id: 'i1', title: c.headers.authorization }]])],
  ]);
  const supa = S.createSupa({ storage, fetch: srv.fetch, now, getConfig });
  await supa.sendCode(' a@example.com ');
  assert.equal(JSON.parse(srv.calls[0].body).email, 'a@example.com');
  assert.equal(srv.calls[0].headers.apikey, 'anon');
  await assert.rejects(supa.verifyCode('a@example.com', '000000'), /コードが正しくないか/);
  const s = await supa.verifyCode('a@example.com', '123 456');
  assert.equal(s.userId, 'u1');
  assert.equal(s.email, 'a@example.com');
  const rows = await supa.db.select('items', { select: '*', library_id: 'eq.L1' });
  assert.equal(rows[0].title, 'Bearer A1');
  assert.match(srv.calls.at(-1).path, /library_id=eq.L1/);
  clock += 3590 * 1000; // 期限の10秒前
  const rows2 = await supa.db.select('items');
  assert.equal(rows2[0].title, 'Bearer A2', '期限前に更新したトークンを使う');
  const saved = await storage.get('session');
  assert.equal(saved.refreshToken, 'R2');
  assert.equal(saved.email, 'a@example.com', '更新してもメールアドレスは残す');
});

test('401 のときは1回だけ更新してやり直す。更新できなければログアウト', async () => {
  const storage = memStorage();
  await storage.set('session', { accessToken: 'OLD', refreshToken: 'R', expiresAt: Math.floor(clock / 1000) + 3600, userId: 'u1' });
  let tries = 0;
  const srv = fakeServer([
    ['POST', /^\/auth\/v1\/token/, async () => [200, { access_token: 'NEW', refresh_token: 'R9', expires_in: 3600 }]],
    ['POST', /^\/rest\/v1\/rpc\/my_libraries$/, async (c) => (tries++, c.headers.authorization === 'Bearer NEW' ? [200, [{ library_id: 'L' }]] : [401, { message: 'JWT expired' }])],
  ]);
  const supa = S.createSupa({ storage, fetch: srv.fetch, now, getConfig });
  assert.deepEqual(await supa.db.rpc('my_libraries'), [{ library_id: 'L' }]);
  assert.equal(tries, 2);

  const storage2 = memStorage();
  await storage2.set('session', { accessToken: 'OLD', refreshToken: 'BAD', expiresAt: Math.floor(clock / 1000) + 3600 });
  const srv2 = fakeServer([
    ['POST', /^\/auth\/v1\/token/, async () => [400, { error: 'invalid_grant' }]],
    ['POST', /^\/rest\/v1\/rpc/, async () => [401, { message: 'JWT expired' }]],
  ]);
  const supa2 = S.createSupa({ storage: storage2, fetch: srv2.fetch, now, getConfig });
  await assert.rejects(supa2.db.rpc('x'), (e) => e.status === 401);
  assert.equal(await storage2.get('session'), undefined, 'ログアウトする');
});

test('データベースのエラー（招待コードの誤りなど）は、そのままの日本語で出す', async () => {
  assert.equal(S.messageFor(400, { code: 'P0001', message: '招待コードが正しくないか、期限が切れています' }), '招待コードが正しくないか、期限が切れています');
  assert.equal(S.messageFor(403, { message: 'new row violates row-level security policy' }), 'この操作をする権限がありません。');
  assert.equal(S.messageFor(429, { msg: 'For security purposes, you can only request this after 40 seconds.' }), '短い時間に何度も送ったため、少し待ってからお試しください。');
  const supa = S.createSupa({ storage: memStorage(), fetch: async () => {}, getConfig: async () => ({ url: '', anonKey: '' }) });
  await assert.rejects(supa.sendCode('a@example.com'), /接続先が設定されていません/);
});

test('Google ログインの戻り先からログイン情報を読む', () => {
  const payload = Buffer.from(JSON.stringify({ sub: 'u9', email: 'g@example.com' })).toString('base64url');
  const s = S.sessionFromRedirect(`https://abc.chromiumapp.org/#access_token=h.${payload}.s&refresh_token=R&expires_at=2000000000&token_type=bearer`);
  assert.deepEqual(s, { accessToken: `h.${payload}.s`, refreshToken: 'R', expiresAt: 2000000000, userId: 'u9', email: 'g@example.com' });
  assert.equal(S.sessionFromRedirect('https://abc.chromiumapp.org/'), null);
  assert.throws(() => S.sessionFromRedirect('https://abc.chromiumapp.org/#error=access_denied&error_description=denied'), /denied/);
});

test('出品データの保存：新しい写真を送り、外した写真は消す', async () => {
  const storage = memStorage();
  await storage.set('session', { accessToken: 'A', refreshToken: 'R', expiresAt: Math.floor(clock / 1000) + 3600, userId: 'u1' });
  const db = { row: null };
  const uploads = [];
  const removed = [];
  const srv = fakeServer([
    ['POST', /^\/rest\/v1\/items$/, async (c) => {
      const [r] = JSON.parse(c.body);
      db.row = Object.assign({ id: 'item1' }, r);
      return [201, [db.row]];
    }],
    ['PATCH', /^\/rest\/v1\/items\?id=eq.item1$/, async (c) => {
      Object.assign(db.row, JSON.parse(c.body));
      return [200, [db.row]];
    }],
    ['POST', /^\/storage\/v1\/object\/item-images\//, async (c) => (uploads.push(decodeURIComponent(c.path)), [200, { Key: 'k' }])],
    ['DELETE', /^\/storage\/v1\/object\/item-images$/, async (c) => (removed.push(...JSON.parse(c.body).prefixes), [200, []])],
  ]);
  const supa = S.createSupa({ storage, fetch: srv.fetch, now, getConfig });
  const lib = L.createLibrary(supa);
  const blob = new Blob(['x'], { type: 'image/jpeg' });
  const saved = await lib.saveItem('LIB', { title: 'ニット', price: 3000 }, [{ blob }, { blob }]);
  assert.equal(db.row.library_id, 'LIB');
  assert.equal(db.row.created_by, 'u1');
  assert.equal(uploads.length, 2);
  assert.match(uploads[0], /^\/storage\/v1\/object\/item-images\/LIB\/item1\/\w+_01\.jpg$/);
  assert.equal(saved.imagePaths.length, 2);
  assert.ok(saved.imagePaths.every((p) => p.startsWith('LIB/item1/')));

  // 1枚目を外し、2枚目を先頭にして新しい写真を足す
  const keep = saved.imagePaths[1];
  const again = await lib.saveItem('LIB', Object.assign({}, saved, { title: 'ニット 改' }), [{ path: keep }, { blob }]);
  assert.equal(again.title, 'ニット 改');
  assert.equal(again.imagePaths[0], keep);
  assert.equal(again.imagePaths.length, 2);
  assert.deepEqual(removed, [saved.imagePaths[0]], '外した写真だけ消す');
});
