-- BUYMA パーソナルショッパー API との連携情報（在庫チェック 段階0）
-- 1人につき「お試し（sandbox）」と「本番（production）」の2つまで。
-- Client Secret とアクセストークンが入るので、ブラウザからは読めないようにする
-- （行レベルの決まりを有効にして、許可の決まりを1つも作らない＝サーバーの管理用接続からしか読み書きできない）。
create table public.buyma_api_connections (
  user_id uuid not null references public.profiles (id) on delete cascade,
  env text not null check (env in ('sandbox', 'production')),
  client_id text not null,
  client_secret text not null,
  access_token text,
  refresh_token text,
  connected_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (user_id, env)
);
alter table public.buyma_api_connections enable row level security;
