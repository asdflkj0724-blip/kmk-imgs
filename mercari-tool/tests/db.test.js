// データベースの決まり（RLS・持ち主とスタッフ・登録数の上限）のテスト。PostgreSQL 16 がない環境では飛ばす
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const bin = process.env.PG_BIN || '/usr/lib/postgresql/16/bin';
test('データベースの決まり：持ち主・スタッフ・関係ない人が、見られる・変えられる範囲', { skip: !fs.existsSync(path.join(bin, 'initdb')) && 'PostgreSQL がありません' }, () => {
  const r = spawnSync('bash', [path.join(__dirname, 'db/run.sh')], { encoding: 'utf8', timeout: 120000 });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /すべて成功/);
});
