-- データベースの決まりのテスト
-- A＝持ち主（最初にログインした人）、B・D＝スタッフ（あとから登録された人）
\set ON_ERROR_STOP 1
insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000a', 'a@example.com');
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000b', 'b@example.com'),
  ('00000000-0000-0000-0000-00000000000d', 'd@example.com');

do $$ begin
  assert (select count(*) from public.libraries) = 1, 'ライブラリは1つだけ（持ち主の分）';
  assert (select owner_id::text from public.libraries) like '%00a', '最初の人が持ち主';
  assert (select count(*) from public.library_members where role = 'staff') = 2, 'あとの人はスタッフとして自動で入る';
  assert (select max_items from public.libraries) = 300, '登録できる商品は最初 300件まで';
end $$;

create temp table ctx (k text primary key, v text);
grant all on ctx to authenticated;

-- ---- A：持ち主は登録できる
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
insert into ctx values ('lib', (select library_id::text from public.my_libraries()));
insert into public.items (library_id, created_by, title, price)
  select v::uuid, auth.uid(), 'ニット セーター', 3000 from ctx where k = 'lib';
insert into storage.objects (bucket_id, name) select 'item-images', v || '/x/1.jpg' from ctx where k = 'lib';
do $$ begin
  assert (select role from public.my_libraries()) = 'owner', 'A は持ち主';
  assert (select count(*) from public.library_members) = 3, '持ち主はスタッフ全員を見られる';
  assert (select count(*) from public.profiles) = 3, '持ち主はスタッフのメールを見られる';
end $$;

-- ---- B：スタッフは見てコピーできる。変更はできない
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
do $$ begin
  assert (select role from public.my_libraries()) = 'staff', 'B はスタッフ';
  assert (select owner_email from public.my_libraries()) = 'a@example.com', '持ち主のメールが見える';
  assert (select count(*) from public.items) = 1, 'B は商品を見られる';
  assert (select count(*) from storage.objects) = 1, 'B は写真を見られる';
  assert (select count(*) from public.profiles) = 2, 'B に見えるのは自分と持ち主だけ（ほかのスタッフは見えない）';
  assert (select count(*) from public.library_members) = 1, 'B に見えるのは自分の参加だけ';
end $$;
update public.items set title = '書き換え';
delete from public.items;
do $$ begin
  assert (select title from public.items) = 'ニット セーター', 'B は商品を変えられない・消せない';
end $$;
do $$ begin
  insert into public.items (library_id, created_by, title) select v::uuid, auth.uid(), '勝手に追加' from ctx where k = 'lib';
  raise exception 'スタッフが登録できてしまった';
exception when insufficient_privilege then null;
end $$;
do $$ begin
  insert into storage.objects (bucket_id, name) select 'item-images', v || '/x/2.jpg' from ctx where k = 'lib';
  raise exception 'スタッフが写真を追加できてしまった';
exception when insufficient_privilege then null;
end $$;
do $$ begin
  insert into public.library_members (library_id, user_id, role) select v::uuid, auth.uid(), 'owner' from ctx where k = 'lib';
  raise exception 'スタッフが持ち主になれてしまった';
exception when insufficient_privilege or unique_violation then null;
end $$;
do $$ begin
  delete from public.library_members;
  raise exception 'スタッフが参加を消せてしまった';
exception when insufficient_privilege then null;
end $$;
do $$ begin
  assert (select count(*) from public.library_members) = 1, 'スタッフは自分で抜けたり、ほかの人を外したりできない';
end $$;
do $$ begin
  update public.profiles set email = 'x@example.com';
  raise exception 'メールアドレスを書き換えられてしまった';
exception when insufficient_privilege then null;
end $$;
-- 定型文は自分の分だけ
insert into public.templates (user_id, name, body) values (auth.uid(), 'B の定型文', 'よろしくお願いします');

-- ---- 登録できる商品の上限（テストでは2件にする）
reset role;
update public.libraries set max_items = 2;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
do $$ begin
  assert (select count(*) from public.templates) = 0, 'ほかの人の定型文は見えない';
end $$;
insert into public.items (library_id, created_by, title) select v::uuid, auth.uid(), '2件目' from ctx where k = 'lib';
do $$ begin
  assert (select item_count from public.my_libraries()) = 2, '登録した数が分かる';
  assert (select max_items from public.my_libraries()) = 2, '上限が分かる';
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000d';
do $$ begin
  assert (select item_count from public.my_libraries()) = 2, 'スタッフにも登録した数が分かる';
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
do $$ begin
  insert into public.items (library_id, created_by, title) select v::uuid, auth.uid(), '3件目' from ctx where k = 'lib';
  raise exception '上限を超えて登録できてしまった';
exception when raise_exception then
  if sqlerrm not like '%登録できる商品は2件までです%' then raise; end if;
end $$;
update public.items set title = 'ニット セーター（新しくした）' where title = 'ニット セーター';
do $$ begin
  assert (select count(*) from public.items where title like '%新しくした%') = 1, '上限でも、登録済みの商品は新しくできる';
end $$;
do $$ begin
  update public.libraries set max_items = 100000;
  raise exception '持ち主が上限を変えられてしまった';
exception when insufficient_privilege then null;
end $$;
update public.libraries set name = '店のライブラリ';
do $$ begin
  assert (select name from public.my_libraries()) = '店のライブラリ', '名前は変えられる';
end $$;
delete from public.items where title = '2件目';
insert into public.items (library_id, created_by, title) select v::uuid, auth.uid(), '消したあとの登録' from ctx where k = 'lib';
do $$ begin
  assert (select item_count from public.my_libraries()) = 2, '消せば、また登録できる';
end $$;
reset role;

-- ---- スタッフを外す（持ち主が Supabase の管理画面でユーザーを削除する）
delete from auth.users where id = '00000000-0000-0000-0000-00000000000b';
do $$ begin
  assert (select count(*) from public.library_members where role = 'staff') = 1, '外したスタッフは参加からも消える';
end $$;

-- ---- 新しいスタッフを登録すると、同じライブラリに入る（持ち主は増えない）
insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000e', 'e@example.com');
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000e';
do $$ begin
  assert (select role from public.my_libraries()) = 'staff', '新しい人もスタッフ';
  assert (select count(*) from public.items) = 2, '登録してすぐ商品が見られる';
end $$;
-- ---- ログインしていない人は何も見えない
reset request.jwt.claim.sub;
do $$ begin
  assert (select count(*) from public.items) = 0, 'ログインしていなければ見えない';
  assert (select count(*) from storage.objects) = 0, '写真も見えない';
end $$;
set role anon;
do $$ begin
  perform count(*) from public.items;
  raise exception 'ログインしていない人が表を読めてしまった';
exception when insufficient_privilege then null;
end $$;
reset role;

-- ---- 「出品済み」の印（E＝スタッフ、A＝持ち主）
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000e';
do $$
declare it uuid; lib uuid;
begin
  select id, library_id into it, lib from public.items limit 1;
  insert into public.listed_marks (item_id, library_id) values (it, lib);
  assert (select count(*) from public.listed_marks) = 1, 'スタッフは出品済みの印を付けられる';
  begin
    insert into public.listed_marks (item_id, library_id, user_id) values (it, lib, '00000000-0000-0000-0000-00000000000a');
    raise exception 'ほかの人の名前で印を付けられてしまった';
  exception when insufficient_privilege then null;
  end;
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
do $$ begin
  assert (select count(*) from public.listed_marks) = 1, '持ち主にも、スタッフの印が見える';
  delete from public.listed_marks;
  assert (select count(*) from public.listed_marks) = 1, '持ち主でも、ほかの人の印は外せない';
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000e';
do $$ begin
  delete from public.listed_marks;
  assert (select count(*) from public.listed_marks) = 0, '自分の印は外せる';
end $$;
reset role;
do $$ begin
  insert into public.listed_marks (item_id, library_id, user_id)
    select id, library_id, '00000000-0000-0000-0000-00000000000e' from public.items limit 1;
  delete from public.items where id = (select item_id from public.listed_marks limit 1);
  assert (select count(*) from public.listed_marks) = 0, '商品を消すと、印も消える';
end $$;
