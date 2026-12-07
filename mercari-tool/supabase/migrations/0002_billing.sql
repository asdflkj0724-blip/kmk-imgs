-- フリマコピー（仮）：月額（サブスク）の仕組み
-- 0001_init.sql のあとに、Supabase の SQL Editor に貼って1回だけ実行してください。
--
-- 決まり
-- - 持ち主も友達も、それぞれが自分の月額を払う。使えるかどうかは、その人自身の支払いだけで決まる
--   （持ち主が払っていなくても、払っている友達は使える。その逆も同じ）
-- - 登録してから3日間は無料で試せる
-- - 支払いの状態は Stripe から届く知らせ（supabase/functions/stripe-webhook）だけが書き換える。
--   本人は見られるが、書き換えられない
-- - 使えない間も、登録したデータは消さない（払えば、また見られる）

-- ---------------------------------------------------------------- 支払いの状態

create table public.billing (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  -- 無料お試しの終わり
  trial_ends_at timestamptz not null default now() + interval '3 days',
  -- Stripe の状態（active・trialing・past_due・canceled など）。'free' は作者が手で付ける「無料で使える人」
  status text not null default 'none',
  -- 今払っている期間の終わり
  current_period_end timestamptz,
  stripe_customer_id text unique,
  stripe_subscription_id text,
  updated_at timestamptz not null default now()
);

alter table public.billing enable row level security;
-- 本人だけが見られる。書き換えは Stripe の知らせ（service_role）だけ
create policy billing_select on public.billing for select using (user_id = auth.uid());
revoke insert, update, delete on public.billing from anon, authenticated;

-- 今までに登録した人にも、今から3日間のお試しを付ける
insert into public.billing (user_id, trial_ends_at)
  select id, now() + interval '3 days' from public.profiles
on conflict (user_id) do nothing;

-- 新しく登録した人：ライブラリに加えて、支払いの状態（お試し3日間）を作る
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  lib uuid;
begin
  insert into profiles (id, email) values (new.id, new.email) on conflict (id) do nothing;
  insert into libraries (owner_id) values (new.id) returning id into lib;
  insert into library_members (library_id, user_id, role) values (lib, new.id, 'owner');
  insert into billing (user_id) values (new.id) on conflict (user_id) do nothing;
  return new;
end;
$$;

-- ---------------------------------------------------------------- 使えるかどうか

-- 支払いの更新の知らせが少し遅れても止まらないよう、期間の終わりから少しだけ待つ
create or replace function public.billing_grace() returns interval
language sql immutable as $$
  select interval '1 day';
$$;

-- ログインしている本人が今使えるか（ほかの人の状態は調べられない）
create or replace function public.has_access() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from billing b
    where b.user_id = auth.uid()
      and (
        b.trial_ends_at > now()
        or b.status = 'free'
        or (b.status in ('active', 'trialing')
            and (b.current_period_end is null or b.current_period_end + billing_grace() > now()))
      )
  );
$$;

-- 画面に出す「自分の状態」
create or replace function public.my_access()
returns table (has_access boolean, status text, trial_ends_at timestamptz, current_period_end timestamptz, server_now timestamptz)
language sql stable security definer set search_path = public as $$
  select public.has_access(), b.status, b.trial_ends_at, b.current_period_end, now()
  from billing b where b.user_id = auth.uid();
$$;

-- ---------------------------------------------------------------- 決まり（RLS）に「使えるか」を足す
-- ライブラリ・参加者・招待の一覧は、使えない間も見られる（友達を外す・抜けるはいつでもできる）

drop policy items_select on public.items;
drop policy items_insert on public.items;
drop policy items_update on public.items;
drop policy items_delete on public.items;
create policy items_select on public.items for select
  using (public.has_access() and public.is_member(library_id));
create policy items_insert on public.items for insert
  with check (public.has_access() and public.is_owner(library_id) and created_by = auth.uid());
create policy items_update on public.items for update
  using (public.has_access() and public.is_owner(library_id))
  with check (public.has_access() and public.is_owner(library_id));
create policy items_delete on public.items for delete
  using (public.has_access() and public.is_owner(library_id));

drop policy templates_all on public.templates;
create policy templates_all on public.templates for all
  using (public.has_access() and user_id = auth.uid())
  with check (public.has_access() and user_id = auth.uid());

drop policy item_images_select on storage.objects;
drop policy item_images_insert on storage.objects;
drop policy item_images_update on storage.objects;
drop policy item_images_delete on storage.objects;
create policy item_images_select on storage.objects for select
  using (bucket_id = 'item-images' and public.has_access() and public.is_member(public.library_of_path(name)));
create policy item_images_insert on storage.objects for insert
  with check (bucket_id = 'item-images' and public.has_access() and public.is_owner(public.library_of_path(name)));
create policy item_images_update on storage.objects for update
  using (bucket_id = 'item-images' and public.has_access() and public.is_owner(public.library_of_path(name)));
create policy item_images_delete on storage.objects for delete
  using (bucket_id = 'item-images' and public.has_access() and public.is_owner(public.library_of_path(name)));

-- ---------------------------------------------------------------- 招待・参加にも「使えるか」を足す

create or replace function public.require_access() returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'ログインしてください'; end if;
  if not has_access() then
    raise exception 'ご利用期間が終わっています。お支払い（月額）に進むと、また使えます';
  end if;
end;
$$;

create or replace function public.create_invite(max_uses integer default 1) returns text
language plpgsql security definer set search_path = public as $$
declare
  lib uuid;
  c text;
begin
  perform require_access();
  select id into lib from libraries where owner_id = auth.uid();
  if lib is null then raise exception 'ライブラリがありません'; end if;
  if (select count(*) from invites where library_id = lib and created_at > now() - interval '1 day') >= 20 then
    raise exception '招待コードは1日20個までです';
  end if;
  if friend_count(lib) >= max_friends(lib) then
    raise exception '招待できる友達は%人までです。新しく招待するには、友達を1人外してください', max_friends(lib);
  end if;
  c := upper(substr(translate(encode(gen_random_bytes(12), 'base64'), '+/=0O1Il', ''), 1, 8));
  insert into invites (library_id, code, created_by, max_uses)
    values (lib, c, auth.uid(), greatest(1, least(coalesce(max_uses, 1), 50)));
  return c;
end;
$$;

create or replace function public.join_library(invite_code text) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  inv invites%rowtype;
begin
  perform require_access();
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
  perform 1 from libraries where id = inv.library_id for update;
  if friend_count(inv.library_id) >= max_friends(inv.library_id) then
    raise exception 'このライブラリはもう満員です（友達は%人まで）。持ち主に確認してください', max_friends(inv.library_id);
  end if;
  insert into library_members (library_id, user_id, role)
    values (inv.library_id, auth.uid(), 'friend');
  update invites set uses = uses + 1 where id = inv.id;
  return inv.library_id;
end;
$$;
