-- フリマコピー（仮）：「出品済み」の印（0002_grants.sql のあとに1回だけ実行）
--
-- スタッフ（や持ち主）が、ライブラリの商品をメルカリに出品したら「出品済み」の印を付ける。
-- 印は、だれが・いつ付けたかを残し、同じライブラリの全員に見える（同じ商品を2回出品しないため）。
-- 印を付けたり外したりできるのは、本人の印だけ。商品を消すと、印も消える。

create table public.listed_marks (
  item_id uuid not null references public.items (id) on delete cascade,
  library_id uuid not null references public.libraries (id) on delete cascade,
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  listed_at timestamptz not null default now(),
  primary key (item_id, user_id)
);
create index listed_marks_library on public.listed_marks (library_id);

-- 印の library_id は、商品の library_id と同じでなければならない
create or replace function public.check_listed_mark() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from items where id = new.item_id and library_id = new.library_id) then
    raise exception 'この商品は、このライブラリにありません';
  end if;
  return new;
end $$;
create trigger listed_marks_check before insert or update on public.listed_marks
  for each row execute function public.check_listed_mark();

alter table public.listed_marks enable row level security;
create policy listed_select on public.listed_marks for select using (public.is_member(library_id));
create policy listed_insert on public.listed_marks for insert
  with check (user_id = auth.uid() and public.is_member(library_id));
create policy listed_delete on public.listed_marks for delete using (user_id = auth.uid());

revoke all on public.listed_marks from anon, authenticated;
grant select, insert, delete on public.listed_marks to authenticated;
