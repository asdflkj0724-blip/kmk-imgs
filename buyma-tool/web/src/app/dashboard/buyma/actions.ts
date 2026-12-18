'use server';
/** BUYMA 連携の画面で使う処理（サーバーの中だけで動く。Client Secret とトークンはブラウザに返さない） */
import { redirect } from 'next/navigation';
import { requireSession } from '../session';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { checkConnection, isBuymaEnv } from '@/lib/buyma';

const clean = (v: FormDataEntryValue | null) => (typeof v === 'string' ? v.trim() : '');
// メールアドレス（@ を含むもの）は、ブラウザが勝手に入れた値の可能性が高いので受け付けない
const looksLikeKey = (v: string) => v.length > 0 && v.length <= 300 && !/[\s@]/.test(v);

/** Client ID と Client Secret を保存する。保存し直したら、前の鍵は使わない（もう一度連携してもらう） */
export async function saveClient(form: FormData) {
  const { user } = await requireSession();
  const env = clean(form.get('env'));
  if (!isBuymaEnv(env)) redirect('/dashboard/buyma?error=bad_env');
  const clientId = clean(form.get('buyma_client_id'));
  const clientSecret = clean(form.get('buyma_client_secret'));
  if (!looksLikeKey(clientId) || !looksLikeKey(clientSecret)) redirect(`/dashboard/buyma?error=bad_client&env=${env}`);

  const { error } = await supabaseAdmin()
    .from('buyma_api_connections')
    .upsert(
      {
        user_id: user.id,
        env,
        client_id: clientId,
        client_secret: clientSecret,
        access_token: null,
        refresh_token: null,
        connected_at: null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id,env' }
    );
  redirect(error ? `/dashboard/buyma?error=save&env=${env}` : `/dashboard/buyma?saved=${env}`);
}

/** 連携できているかを、データを変えない読み出し1回で確かめる */
export async function testConnection(form: FormData) {
  const { user } = await requireSession();
  const env = clean(form.get('env'));
  if (!isBuymaEnv(env)) redirect('/dashboard/buyma?error=bad_env');
  const { data: row } = await supabaseAdmin()
    .from('buyma_api_connections')
    .select('access_token')
    .eq('user_id', user.id)
    .eq('env', env)
    .maybeSingle();
  if (!row?.access_token) redirect(`/dashboard/buyma?error=not_connected&env=${env}`);
  const status = await checkConnection(env, row.access_token);
  redirect(`/dashboard/buyma?checked=${env}&status=${status}`);
}
