#!/usr/bin/env bash
# データベースの決まり（RLS・招待）のテスト。PostgreSQL 16 が必要（Supabase は使わない）
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
BIN="${PG_BIN:-/usr/lib/postgresql/16/bin}"
DATA="$(mktemp -d)"; chmod 777 "$DATA"
RUNAS=(); [ "$(id -u)" = 0 ] && RUNAS=(su postgres -s /bin/bash -c)
run() { if [ ${#RUNAS[@]} -gt 0 ]; then "${RUNAS[@]}" "$*"; else bash -c "$*"; fi; }
run "$BIN/initdb -D $DATA/db -A trust -U postgres >/dev/null"
run "$BIN/pg_ctl -D $DATA/db -o '-k $DATA -p 54329 -c listen_addresses=' -l $DATA/log -w start >/dev/null"
trap 'run "$BIN/pg_ctl -D $DATA/db -m immediate stop >/dev/null" || true; rm -rf "$DATA"' EXIT
PSQL=(psql -h "$DATA" -p 54329 -U postgres -v ON_ERROR_STOP=1 -q -X)
"${PSQL[@]}" -c 'create database t' >/dev/null
"${PSQL[@]}" -d t -f "$HERE/supabase-stub.sql" >/dev/null
for f in "$HERE"/../../supabase/migrations/*.sql; do "${PSQL[@]}" -d t -f "$f" >/dev/null; done
"${PSQL[@]}" -d t -f "$HERE/rls.test.sql"
"${PSQL[@]}" -d t -f "$HERE/billing.test.sql"
echo "DB テスト：すべて成功"
