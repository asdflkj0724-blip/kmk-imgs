-- データベースの決まりのテスト
-- A＝持ち主、B＝招待されたスタッフ、C＝関係ない人
\set ON_ERROR_STOP 1
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'a@example.com'),
  ('00000000-0000-0000-0000-00000000000b', 'b@example.com'),
  ('00000000-0000-0000-0000-00000000000c', 'c@example.com'),
  ('00000000-0000-0000-0000-00000000000d', 'd@example.com'),
  ('00000000-0000-0000-0000-00000000000e', 'e@example.com'),
  ('00000000-0000-0000-0000-00000000000f', 'f@example.com');

-- 登録すると、自分のライブラリと持ち主の参加ができる
do $$ begin
  assert (select count(*) from public.libraries) = 6, 'ライブラリが1人1つずつできる';
  assert (select count(*) from public.library_members where role = 'owner') = 6, '持ち主として参加';
end $$;

create temp table ctx (k text primary key, v text);
grant all on ctx to authenticated;

-- ---- A：出品データを登録して、招待コードを作る
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
insert into ctx values ('libA', (select id::text from public.libraries));
insert into public.items (library_id, created_by, title, price)
  select v::uuid, auth.uid(), 'ニット セーター', 3000 from ctx where k = 'libA';
insert into ctx values ('code', public.create_invite(1));
insert into ctx values ('codeD', public.create_invite(1));
insert into ctx values ('codeE', public.create_invite(1));
insert into ctx values ('codeF', public.create_invite(1));
insert into storage.objects (bucket_id, name)
  select 'item-images', v || '/x/1.jpg' from ctx where k = 'libA';
do $$ begin
  assert (select count(*) from public.libraries) = 1, 'A には自分のライブラリだけ見える';
  assert length((select v from ctx where k = 'code')) = 8, '招待コードは8文字';
end $$;

-- ---- C：関係ない人は何も見えない・入れない
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
do $$ begin
  assert (select count(*) from public.items) = 0, 'C には A の出品データが見えない';
  assert (select count(*) from storage.objects) = 0, 'C には A の写真が見えない';
  assert (select count(*) from public.invites) = 0, 'C には招待コードが見えない';
  assert (select count(*) from public.profiles) = 1, 'C には自分のプロフィールだけ';
end $$;
do $$ begin
  insert into public.items (library_id, created_by, title)
    select v::uuid, auth.uid(), '勝手に追加' from ctx where k = 'libA';
  raise exception 'C が A のライブラリに追加できてしまった';
exception when insufficient_privilege then null;
end $$;
do $$ begin
  perform public.join_library('WRONG123');
  raise exception '間違ったコードで参加できてしまった';
exception when raise_exception then
  if sqlerrm like '%できてしまった%' then raise; end if;
end $$;

-- ---- B：招待コードで参加して、見る。変更はできない
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
select public.join_library(lower(v)) from ctx where k = 'code';
do $$ begin
  assert (select count(*) from public.items) = 1, 'B は A の出品データを見られる';
  assert (select count(*) from storage.objects) = 1, 'B は A の写真を見られる';
  assert (select count(*) from public.my_libraries()) = 2, 'B は自分と A のライブラリに参加';
  assert (select owner_email from public.my_libraries() where role = 'friend') = 'a@example.com', '持ち主のメールが見える';
end $$;
update public.items set title = '書き換え';
do $$ begin
  assert (select title from public.items) = 'ニット セーター', 'B は出品データを変えられない';
end $$;
delete from public.items;
do $$ begin
  assert (select count(*) from public.items) = 1, 'B は出品データを消せない';
end $$;
do $$ begin
  insert into storage.objects (bucket_id, name) select 'item-images', v || '/x/2.jpg' from ctx where k = 'libA';
  raise exception 'B が写真を追加できてしまった';
exception when insufficient_privilege then null;
end $$;

-- ---- D：もう1人のスタッフ。スタッフどうしはメールが見えない
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000d';
select public.join_library(v) from ctx where k = 'codeD';
do $$ begin
  assert (select count(*) from public.profiles) = 2, 'D に見えるのは自分と持ち主だけ（B は見えない）';
  assert (select count(*) from public.items) = 1, 'D も出品データを見られる';
end $$;

-- ---- E：3人目は入れる。F：4人目は入れない（スタッフは3人まで）
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000e';
select public.join_library(v) from ctx where k = 'codeE';
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000f';
do $$ begin
  perform public.join_library((select v from ctx where k = 'codeF'));
  raise exception '4人目が参加できてしまった';
exception when raise_exception then
  if sqlerrm not like '%満員%' then raise; end if;
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
do $$ begin
  perform public.create_invite(1);
  raise exception '満員なのに招待コードを作れてしまった';
exception when raise_exception then
  if sqlerrm not like '%3人まで%' then raise; end if;
end $$;
-- E を外すと、また招待できる
delete from public.library_members where user_id = '00000000-0000-0000-0000-00000000000e';
do $$ begin
  assert length(public.create_invite(1)) = 8, '1人外すとまた招待できる';
end $$;

-- ---- C：使い終わった招待コード（1回限り）では入れない
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
do $$ begin
  perform public.join_library((select v from ctx where k = 'code'));
  raise exception '使い終わったコードで参加できてしまった';
exception when raise_exception then
  if sqlerrm like '%できてしまった%' then raise; end if;
end $$;

-- ---- A：スタッフが見え、スタッフを外せる
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
do $$ begin
  assert (select count(*) from public.library_members) = 3, 'A はメンバー（自分＋B＋D）を見られる';
  assert (select count(*) from public.profiles) = 3, 'A は B と D のメールを見られる';
end $$;
delete from public.library_members where role = 'owner';
do $$ begin
  assert (select count(*) from public.library_members where role = 'owner') = 1, '持ち主は外せない';
end $$;
delete from public.library_members where user_id = '00000000-0000-0000-0000-00000000000b';

-- ---- B：外されたら見えない
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
do $$ begin
  assert (select count(*) from public.items) = 0, '外された B には見えない';
  assert (select count(*) from storage.objects) = 0, '外された B には写真も見えない';
end $$;
reset role;
