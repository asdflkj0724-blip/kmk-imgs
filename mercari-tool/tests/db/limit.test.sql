-- 登録できる商品の数の上限のテスト（L＝持ち主）
\set ON_ERROR_STOP 1
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000021', 'l@example.com');
do $$ begin
  assert (select max_items from public.libraries l join auth.users u on u.id = l.owner_id where u.email = 'l@example.com') = 500, '上限は最初 500件';
end $$;
-- 作者が SQL で上限を変える（テストでは2件）
update public.libraries set max_items = 2
  where owner_id = '00000000-0000-0000-0000-000000000021';

create temp table ctx (k text primary key, v text);
grant all on ctx to authenticated;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000021';
insert into ctx values ('lib', (select library_id::text from public.my_libraries()));
insert into public.items (library_id, created_by, title) select v::uuid, auth.uid(), '1件目' from ctx where k = 'lib';
insert into public.items (library_id, created_by, title) select v::uuid, auth.uid(), '2件目' from ctx where k = 'lib';
do $$ begin
  assert (select item_count from public.my_libraries()) = 2, '登録した数が分かる';
  assert (select max_items from public.my_libraries()) = 2, '上限が分かる';
end $$;
do $$ begin
  insert into public.items (library_id, created_by, title) select v::uuid, auth.uid(), '3件目' from ctx where k = 'lib';
  raise exception '上限を超えて登録できてしまった';
exception when raise_exception then
  if sqlerrm not like '%登録できる商品は2件までです%' then raise; end if;
end $$;
update public.items set title = '1件目（新しくした）' where title = '1件目';
do $$ begin
  assert (select count(*) from public.items where title = '1件目（新しくした）') = 1, '上限でも、登録済みの商品は新しくできる';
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
