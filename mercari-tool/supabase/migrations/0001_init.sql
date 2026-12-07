-- フリマコピー（仮）：データベースの初期設定
-- Supabase の SQL Editor に貼って、1回だけ実行してください。
--
-- しくみ
-- - ログインした人には、自分専用の「ライブラリ」（出品データの置き場）が1つずつ自動でできる
-- - ライブラリの持ち主（owner）は出品データを登録・修正・削除できる
-- - 招待コードで入ったスタッフ（friend）は、そのライブラリの出品データを見てコピー出品できる（変更はできない）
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
  max_items integer not null default 500 check (max_items between 1 and 100000),
  created_at timestamptz not null default now()
);

create table public.library_members (
  library_id uuid not null references public.libraries (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  role text not null check (role in ('owner', 'friend')),
  created_at timestamptz not null default now(),
  primary key (library_id, user_id)
);
create index library_members_user_idx on public.library_members (user_id);

create table public.invites (
  id uuid primary key default gen_random_uuid(),
  library_id uuid not null references public.libraries (id) on delete cascade,
  code text not null unique,
  created_by uuid not null references public.profiles (id) on delete cascade,
  expires_at timestamptz not null default now() + interval '7 days',
  max_uses integer not null default 1 check (max_uses between 1 and 50),
  uses integer not null default 0,
  revoked boolean not null default false,
  created_at timestamptz not null default now()
);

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
  insert into libraries (owner_id) values (new.id) returning id into lib;
  insert into library_members (library_id, user_id, role) values (lib, new.id, 'owner');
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

-- ---------------------------------------------------------------- 招待

-- 1つのライブラリに参加できるスタッフの数（将来、料金プランごとに変える場合はここを直す）
create or replace function public.max_friends(lib uuid) returns integer
language sql stable as $$
  select 3;
$$;

create or replace function public.friend_count(lib uuid) returns integer
language sql stable security definer set search_path = public as $$
  select count(*)::integer from library_members where library_id = lib and role = 'friend';
$$;

-- 持ち主が招待コードを作る（8文字・7日間有効）
create or replace function public.create_invite(max_uses integer default 1) returns text
language plpgsql security definer set search_path = public as $$
declare
  lib uuid;
  c text;
begin
  select id into lib from libraries where owner_id = auth.uid();
  if lib is null then raise exception 'ライブラリがありません'; end if;
  if (select count(*) from invites where library_id = lib and created_at > now() - interval '1 day') >= 20 then
    raise exception '招待コードは1日20個までです';
  end if;
  if friend_count(lib) >= max_friends(lib) then
    raise exception '招待できるスタッフは%人までです。新しく招待するには、スタッフを1人外してください', max_friends(lib);
  end if;
  c := upper(substr(translate(encode(gen_random_bytes(12), 'base64'), '+/=0O1Il', ''), 1, 8));
  insert into invites (library_id, code, created_by, max_uses)
    values (lib, c, auth.uid(), greatest(1, least(coalesce(max_uses, 1), 50)));
  return c;
end;
$$;

-- スタッフが招待コードでライブラリに入る
create or replace function public.join_library(invite_code text) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  inv invites%rowtype;
begin
  if auth.uid() is null then raise exception 'ログインしてください'; end if;
  select * into inv from invites where code = upper(trim(invite_code)) for update;
  if inv.id is null or inv.revoked or inv.expires_at < now() or inv.uses >= inv.max_uses then
    raise exception '招待コードが正しくないか、期限が切れています';
  end if;
  if exists (select 1 from libraries where id = inv.library_id and owner_id = auth.uid()) then
    raise exception '自分のライブラリには参加できません';
  end if;
  if exists (select 1 from library_members where library_id = inv.library_id and user_id = auth.uid()) then
    return inv.library_id; -- もう参加している
  end if;
  -- 同時に参加しても人数を超えないよう、ライブラリの行を押さえてから数える
  perform 1 from libraries where id = inv.library_id for update;
  if friend_count(inv.library_id) >= max_friends(inv.library_id) then
    raise exception 'このライブラリはもう満員です（スタッフは%人まで）。持ち主に確認してください', max_friends(inv.library_id);
  end if;
  insert into library_members (library_id, user_id, role)
    values (inv.library_id, auth.uid(), 'friend');
  update invites set uses = uses + 1 where id = inv.id;
  return inv.library_id;
end;
$$;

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
alter table public.invites enable row level security;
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

-- 自分の参加は見られる。持ち主はメンバー全員を見られ、スタッフを外せる。スタッフは自分で抜けられる
create policy members_select on public.library_members for select
  using (user_id = auth.uid() or public.is_owner(library_id));
create policy members_delete on public.library_members for delete
  using (role = 'friend' and (user_id = auth.uid() or public.is_owner(library_id)));

create policy invites_select on public.invites for select using (public.is_owner(library_id));
create policy invites_update on public.invites for update
  using (public.is_owner(library_id)) with check (public.is_owner(library_id));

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
