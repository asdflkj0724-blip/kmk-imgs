-- フリマコピー（仮）：データベースの初期設定
-- Supabase の SQL Editor に貼って、1回だけ実行してください。
--
-- しくみ（お店の中で使う形）
-- - いちばん最初にログインした人が「持ち主」になり、出品データの置き場（ライブラリ）が1つできる
-- - そのあとに登録された人は、みな「スタッフ」として、そのライブラリに自動で入る（招待コードはない）
--   スタッフの登録は、持ち主が Supabase の管理画面（Authentication → Users → Add user）で行い、
--   自分で登録（Sign up）はできないようにしておく（docs/SETUP.md）
-- - 持ち主は出品データを登録・修正・削除できる。スタッフは見てコピー出品できる（変更はできない）
-- - 誰が何をコピー出品したかは記録しない
-- - 写真は Storage の item-images（非公開）に「ライブラリID/商品ID/番号.jpg」で置く

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- テーブル

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text,
  display_name text,
  created_at timestamptz not null default now()
);

create table public.libraries (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null unique references public.profiles (id) on delete cascade,
  name text not null default 'マイライブラリ',
  -- 登録できる商品の数の上限（変えるときは SQL Editor で update。持ち主は画面から変えられない）
  max_items integer not null default 300 check (max_items between 1 and 100000),
  created_at timestamptz not null default now()
);

create table public.library_members (
  library_id uuid not null references public.libraries (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  role text not null check (role in ('owner', 'staff')),
  created_at timestamptz not null default now(),
  primary key (library_id, user_id)
);
create index library_members_user_idx on public.library_members (user_id);


-- 出品データ。platform は販売先（mercari／将来 shops）。メルカリ固有の値は列で持ち、それ以外は extra に入れる
create table public.items (
  id uuid primary key default gen_random_uuid(),
  library_id uuid not null references public.libraries (id) on delete cascade,
  created_by uuid not null references public.profiles (id) on delete cascade,
  platform text not null default 'mercari' check (platform in ('mercari', 'shops')),
  title text not null default '' check (char_length(title) <= 200),
  description text not null default '' check (char_length(description) <= 5000),
  category text[] not null default '{}',
  brand text not null default '',
  condition text not null default '',
  shipping_payer text not null default '',
  shipping_method text not null default '',
  ship_from text not null default '',
  days_to_ship text not null default '',
  price integer check (price is null or (price >= 0 and price <= 99999999)),
  image_paths text[] not null default '{}',
  source_url text not null default '',
  -- 管理番号（持ち主が付ける。出品するとき、商品名と説明の最後に付く）
  manage_no text not null default '' check (char_length(manage_no) <= 20),
  note text not null default '',
  extra jsonb not null default '{}'::jsonb,
  archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index items_library_idx on public.items (library_id, archived, updated_at desc);

-- 定型文（説明文に足す文章）。自分だけが使う
create table public.templates (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 40),
  body text not null default '' check (char_length(body) <= 2000),
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- 判定の道具
-- （表の決まりの中で同じ表を読むと無限にくり返すため、security definer の関数で判定する）

create or replace function public.is_member(lib uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from library_members where library_id = lib and user_id = auth.uid());
$$;

create or replace function public.is_owner(lib uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from libraries where id = lib and owner_id = auth.uid());
$$;

-- 相手のメールアドレスを見てよいか：持ち主は参加しているスタッフを、スタッフは持ち主を見られる（スタッフどうしは見えない）
create or replace function public.shares_library(other uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from libraries l join library_members m on m.library_id = l.id
    where (l.owner_id = auth.uid() and m.user_id = other)
       or (l.owner_id = other and m.user_id = auth.uid())
  );
$$;

-- Storage のパス「ライブラリID/…」の先頭をライブラリIDとして読む（形が違えば null）
create or replace function public.library_of_path(path text) returns uuid
language plpgsql immutable as $$
begin
  return split_part(path, '/', 1)::uuid;
exception when others then
  return null;
end;
$$;

-- ---------------------------------------------------------------- 新しく登録した人の準備

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  lib uuid;
begin
  insert into profiles (id, email) values (new.id, new.email) on conflict (id) do nothing;
  -- 同時に2人登録しても持ち主が2人にならないよう、順番に処理する
  perform pg_advisory_xact_lock(hashtext('frima-copy-owner'));
  select id into lib from libraries order by created_at limit 1;
  if lib is null then
    -- いちばん最初の人：持ち主。ライブラリを作る
    insert into libraries (owner_id) values (new.id) returning id into lib;
    insert into library_members (library_id, user_id, role) values (lib, new.id, 'owner');
  else
    -- 2人目から：スタッフとして入る
    insert into library_members (library_id, user_id, role) values (lib, new.id, 'staff')
      on conflict do nothing;
  end if;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger items_touch before update on public.items
  for each row execute function public.touch_updated_at();

-- 登録できる商品の数の上限。新しく登録するときだけ数える（登録済みの商品を新しくするのは、上限に関係なくできる）
create or replace function public.check_item_limit() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  lim integer;
  n integer;
begin
  -- 同時に登録しても上限を超えないよう、ライブラリの行を押さえてから数える
  select max_items into lim from libraries where id = new.library_id for update;
  select count(*) into n from items where library_id = new.library_id;
  if n >= lim then
    raise exception '登録できる商品は%件までです。新しく登録するには、使わなくなった商品を削除してください', lim;
  end if;
  return new;
end;
$$;

create trigger items_limit before insert on public.items
  for each row execute function public.check_item_limit();

-- ---------------------------------------------------------------- 一覧

-- 参加しているライブラリの一覧（持ち主の名前つき）
create or replace function public.my_libraries()
returns table (library_id uuid, name text, role text, owner_email text, owner_name text, item_count integer, max_items integer)
language sql stable security definer set search_path = public as $$
  select l.id, l.name, m.role, p.email, p.display_name,
    (select count(*)::integer from items i where i.library_id = l.id), l.max_items
  from library_members m
  join libraries l on l.id = m.library_id
  join profiles p on p.id = l.owner_id
  where m.user_id = auth.uid()
  order by (m.role = 'owner') desc, m.created_at;
$$;

-- ---------------------------------------------------------------- 決まり（RLS）

alter table public.profiles enable row level security;
alter table public.libraries enable row level security;
alter table public.library_members enable row level security;
alter table public.items enable row level security;
alter table public.templates enable row level security;

create policy profiles_select on public.profiles for select
  using (id = auth.uid() or public.shares_library(id));
create policy profiles_update on public.profiles for update
  using (id = auth.uid()) with check (id = auth.uid());

create policy libraries_select on public.libraries for select using (public.is_member(id));
create policy libraries_update on public.libraries for update
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());
-- 持ち主が変えられるのは名前だけ（上限は変えられない）
revoke update on public.libraries from anon, authenticated;
grant update (name) on public.libraries to authenticated;

-- 自分の参加は見られる。持ち主はスタッフ全員を見られる
-- （スタッフを外すときは、持ち主が Supabase の管理画面でそのスタッフを削除する）
create policy members_select on public.library_members for select
  using (user_id = auth.uid() or public.is_owner(library_id));

create policy items_select on public.items for select using (public.is_member(library_id));
create policy items_insert on public.items for insert
  with check (public.is_owner(library_id) and created_by = auth.uid());
create policy items_update on public.items for update
  using (public.is_owner(library_id)) with check (public.is_owner(library_id));
create policy items_delete on public.items for delete using (public.is_owner(library_id));

create policy templates_all on public.templates for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ---------------------------------------------------------------- 写真（Storage）

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('item-images', 'item-images', false, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

create policy item_images_select on storage.objects for select
  using (bucket_id = 'item-images' and public.is_member(public.library_of_path(name)));
create policy item_images_insert on storage.objects for insert
  with check (bucket_id = 'item-images' and public.is_owner(public.library_of_path(name)));
create policy item_images_update on storage.objects for update
  using (bucket_id = 'item-images' and public.is_owner(public.library_of_path(name)));
create policy item_images_delete on storage.objects for delete
  using (bucket_id = 'item-images' and public.is_owner(public.library_of_path(name)));
