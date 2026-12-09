-- フリマコピー（仮）：拡張機能から表を使えるようにする（0001_init.sql のあとに1回だけ実行）
--
-- 新しい Supabase のプロジェクトでは、表を作っても、拡張機能（ログインした人）からは自動で使えない。
-- ここで、使ってよい操作だけをはっきり許可する。誰がどの行を見られるか・変えられるかは、
-- これまでどおり 0001_init.sql の決まり（RLS）が守る。ログインしていない人には何も許可しない。

grant usage on schema public to authenticated;

grant select on public.profiles to authenticated;
grant update (display_name) on public.profiles to authenticated;

grant select on public.libraries to authenticated;
grant update (name) on public.libraries to authenticated;

grant select on public.library_members to authenticated;

grant select, insert, update, delete on public.items to authenticated;
grant select, insert, update, delete on public.templates to authenticated;
