-- 月額（サブスク）の決まりのテスト
-- G＝持ち主、H＝G の友達。それぞれが自分の支払いだけで使えるかが決まる
\set ON_ERROR_STOP 1
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000000011', 'g@example.com'),
  ('00000000-0000-0000-0000-000000000012', 'h@example.com');

do $$ begin
  assert (select count(*) from public.billing where user_id::text like '%0011') = 1, '登録すると支払いの状態ができる';
  assert (select trial_ends_at from public.billing where user_id::text like '%0011')
    between now() + interval '71 hours' and now() + interval '73 hours', 'お試しは3日間';
end $$;

create temp table ctx (k text primary key, v text);
grant all on ctx to authenticated;

-- ---- お試し中：G が登録して招待、H が参加して見られる
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000011';
insert into ctx values ('libG', (select library_id::text from public.my_libraries() where role = 'owner'));
insert into public.items (library_id, created_by, title)
  select v::uuid, auth.uid(), 'お試し中の登録' from ctx where k = 'libG';
insert into storage.objects (bucket_id, name) select 'item-images', v || '/x/1.jpg' from ctx where k = 'libG';
insert into ctx values ('code', public.create_invite(1));
insert into ctx values ('code2', public.create_invite(1));
do $$ begin
  assert (select has_access from public.my_access()), 'お試し中は使える';
  assert (select status from public.my_access()) = 'none', 'まだ払っていない';
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000012';
select public.join_library(v) from ctx where k = 'code';
do $$ begin
  assert (select count(*) from public.items) = 1, 'お試し中の友達は見られる';
end $$;

-- ---- 本人は支払いの状態を書き換えられない（お試しを延ばせない）
do $$ begin
  update public.billing set trial_ends_at = now() + interval '100 years';
  raise exception '自分でお試しを延ばせてしまった';
exception when insufficient_privilege then null;
end $$;
do $$ begin
  insert into public.billing (user_id, status) values ('00000000-0000-0000-0000-000000000099', 'free');
  raise exception '支払いの状態を作れてしまった';
exception when insufficient_privilege then null;
end $$;
do $$ begin
  assert (select count(*) from public.billing) = 1, 'ほかの人の支払いの状態は見えない（持ち主のものも）';
end $$;

-- ---- G のお試しが終わる（H はまだお試し中）
reset role;
update public.billing set trial_ends_at = now() - interval '1 minute' where user_id::text like '%0011';
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000011';
do $$ begin
  assert not (select has_access from public.my_access()), 'お試しが終わると使えない';
  assert (select count(*) from public.items) = 0, '使えない間は商品が見えない';
  assert (select count(*) from storage.objects) = 0, '使えない間は写真が見えない';
  assert (select count(*) from public.my_libraries()) = 1, 'ライブラリの一覧は見られる';
end $$;
do $$ begin
  insert into public.items (library_id, created_by, title)
    select v::uuid, auth.uid(), '期限切れの登録' from ctx where k = 'libG';
  raise exception '使えないのに登録できてしまった';
exception when insufficient_privilege then null;
end $$;
do $$ begin
  perform public.create_invite(1);
  raise exception '使えないのに招待できてしまった';
exception when raise_exception then
  if sqlerrm not like '%ご利用期間が終わっています%' then raise; end if;
end $$;
-- 持ち主が払っていなくても、友達は自分の支払い（お試し）で見られる
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000012';
do $$ begin
  assert (select count(*) from public.items) = 1, '友達の利用は持ち主の支払いに関係しない';
  assert (select count(*) from storage.objects) = 1, '写真も同じ';
end $$;

-- ---- G が払う（Stripe の知らせで書き換わる）→ また使える。データは残っている
reset role;
update public.billing set status = 'active', current_period_end = now() + interval '30 days'
  where user_id::text like '%0011';
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000011';
do $$ begin
  assert (select has_access from public.my_access()), '払うと使える';
  assert (select count(*) from public.items) = 1, '前に登録したデータが残っている';
end $$;

-- ---- H のお試しが終わる：H だけ使えなくなる。G は使える
reset role;
update public.billing set trial_ends_at = now() - interval '1 minute' where user_id::text like '%0012';
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000012';
do $$ begin
  assert (select count(*) from public.items) = 0, '友達自身が払っていなければ見えない';
  assert (select count(*) from storage.objects) = 0, '写真も見えない';
end $$;
do $$ begin
  perform public.join_library((select v from ctx where k = 'code2'));
  raise exception '使えないのに参加できてしまった';
exception when raise_exception then
  if sqlerrm not like '%ご利用期間が終わっています%' then raise; end if;
end $$;
delete from public.library_members where user_id = auth.uid() and role = 'friend';
do $$ begin
  assert (select count(*) from public.my_libraries()) = 1, '使えない間も、抜けることはできる';
end $$;

-- ---- 期間の終わり：少しの猶予のあとで止まる。解約（canceled）・支払い失敗（past_due）は使えない
reset role;
update public.billing set current_period_end = now() - interval '2 hours' where user_id::text like '%0011';
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000011';
do $$ begin assert public.has_access(), '更新の知らせが少し遅れても使える'; end $$;
reset role;
update public.billing set current_period_end = now() - interval '2 days' where user_id::text like '%0011';
set role authenticated;
do $$ begin assert not public.has_access(), '期間が終わって猶予も過ぎると使えない'; end $$;
reset role;
update public.billing set status = 'past_due', current_period_end = now() + interval '30 days' where user_id::text like '%0011';
set role authenticated;
do $$ begin assert not public.has_access(), '支払いに失敗している間は使えない'; end $$;
reset role;
update public.billing set status = 'canceled' where user_id::text like '%0011';
set role authenticated;
do $$ begin assert not public.has_access(), '解約すると使えない'; end $$;

-- ---- 作者が手で「無料」にした人は、ずっと使える
reset role;
update public.billing set status = 'free', current_period_end = null where user_id::text like '%0011';
set role authenticated;
do $$ begin assert public.has_access(), '「free」はずっと使える'; end $$;

-- ---- ログインしていない人は使えない
reset request.jwt.claim.sub;
do $$ begin assert not public.has_access(), 'ログインしていなければ使えない'; end $$;
reset role;
