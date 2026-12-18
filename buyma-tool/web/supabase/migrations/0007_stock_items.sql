-- 在庫チェック（段階2・3）：タオバオ・天猫の商品と BUYMA の商品の対応表
-- mapping：タオバオの色・サイズ（番号 vid）と BUYMA の色・サイズの名前の対応
-- last_checked：最後に拡張機能で読んだ在庫（ページから読んだそのまま）
-- last_sent：最後に BUYMA に送った在庫状態（段階4で使う。BUYMA の API では今の在庫を読み出せないため、ここに覚えておく）
-- 読み書きはサーバーの管理用接続だけ（行レベルの決まりを有効にして、許可の決まりは作らない）。
create table public.stock_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  source text not null check (source in ('taobao', 'tmall')),
  item_id text not null,
  source_url text not null,
  title text not null default '',
  buyma_product_id text,
  mapping jsonb not null default '{"props":[],"fixed":{"color":"","size":""}}'::jsonb,
  last_checked jsonb,
  last_checked_at timestamptz,
  last_sent jsonb,
  last_sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, source, item_id)
);
create index stock_items_user_idx on public.stock_items (user_id, updated_at desc);
alter table public.stock_items enable row level security;
