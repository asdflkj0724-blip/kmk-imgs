/** 「BUYMA と連携する」を押したとき：BUYMA の認証画面へ送り出す（公式の OAuth 2.0 の手順） */
import { NextResponse } from 'next/server';
import { supabaseServer } from '@/lib/supabase/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { STATE_COOKIE, STATE_MAX_AGE_SEC, authorizeUrl, callbackUrl, isBuymaEnv, newState, packState } from '@/lib/buyma';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const url = new URL(req.url);
  const back = (q: string) => NextResponse.redirect(new URL(`/dashboard/buyma?${q}`, url.origin), 303);

  const { data } = await (await supabaseServer()).auth.getUser();
  if (!data.user) return NextResponse.redirect(new URL('/login?next=/dashboard/buyma', url.origin), 303);

  const env = url.searchParams.get('env');
  if (!isBuymaEnv(env)) return back('error=bad_env');

  const { data: row } = await supabaseAdmin()
    .from('buyma_api_connections')
    .select('client_id')
    .eq('user_id', data.user.id)
    .eq('env', env)
    .maybeSingle();
  if (!row?.client_id) return back(`error=no_client&env=${env}`);

  const state = newState();
  const res = NextResponse.redirect(authorizeUrl(env, row.client_id, callbackUrl(url.origin), state), 303);
  res.cookies.set(STATE_COOKIE, packState(env, state), {
    httpOnly: true,
    secure: url.protocol === 'https:',
    sameSite: 'lax',
    path: '/api/buyma',
    maxAge: STATE_MAX_AGE_SEC,
  });
  return res;
}
