/**
 * BUYMA の認証画面で「インストールする」を押した後に戻ってくるところ（Callback URL）。
 * 受け取った code をアクセストークンに取り替えて、サーバーの中だけに保存する。
 * トークンは画面にもログにも出さない。
 */
import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { supabaseServer } from '@/lib/supabase/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { STATE_COOKIE, callbackUrl, exchangeCode, sameState, unpackState } from '@/lib/buyma';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const url = new URL(req.url);
  const store = await cookies();
  const saved = unpackState(store.get(STATE_COOKIE)?.value);

  const finish = (q: string) => {
    const res = NextResponse.redirect(new URL(`/dashboard/buyma?${q}`, url.origin), 303);
    res.cookies.set(STATE_COOKIE, '', { path: '/api/buyma', maxAge: 0 });
    return res;
  };

  const { data } = await (await supabaseServer()).auth.getUser();
  if (!data.user) return finish('error=login');

  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state') || '';
  if (url.searchParams.get('error') || !code) return finish('error=denied');
  if (!saved || !sameState(saved.state, state)) return finish('error=state');

  const db = supabaseAdmin();
  const { data: row } = await db
    .from('buyma_api_connections')
    .select('client_id, client_secret')
    .eq('user_id', data.user.id)
    .eq('env', saved.env)
    .maybeSingle();
  if (!row) return finish(`error=no_client&env=${saved.env}`);

  const token = await exchangeCode(saved.env, {
    code,
    clientId: row.client_id,
    clientSecret: row.client_secret,
    redirectUri: callbackUrl(url.origin),
  });
  if (!token.ok) return finish(`error=token&status=${token.status}&env=${saved.env}`);

  const now = new Date().toISOString();
  const { error } = await db
    .from('buyma_api_connections')
    .update({ access_token: token.accessToken, refresh_token: token.refreshToken, connected_at: now, updated_at: now })
    .eq('user_id', data.user.id)
    .eq('env', saved.env);
  if (error) return finish(`error=save&env=${saved.env}`);
  return finish(`connected=${saved.env}`);
}
