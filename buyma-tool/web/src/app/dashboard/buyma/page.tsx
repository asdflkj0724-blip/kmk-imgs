import { headers } from 'next/headers';
import { requireSession } from '../session';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { BUYMA_ENVS, BUYMA_ENV_LABELS, callbackUrl, describeCheck, isBuymaEnv, type BuymaEnv } from '@/lib/buyma';
import { CopyButton } from '../CopyButton';
import { saveClient, testConnection } from './actions';

const ERRORS: Record<string, string> = {
  bad_env: '画面の指定がおかしいようです。もう一度お試しください。',
  bad_client:
    'Client ID と Client Secret を両方入れてください（空白は入れません）。メールアドレスが入っていたら、ブラウザが勝手に入れたものなので消して、BUYMA Partners の番号を貼り付けてください。',
  no_client: '先に Client ID と Client Secret を保存してください。',
  not_connected: 'まだ BUYMA と連携していません。「BUYMA と連携する」を押してください。',
  login: 'ログインが切れていました。ログインし直してから、もう一度「BUYMA と連携する」を押してください。',
  denied: 'BUYMA の画面で連携が取りやめられました。もう一度お試しください。',
  state: '連携の確認ができませんでした（時間が10分以上たったか、別の画面から戻ってきた可能性があります）。もう一度「BUYMA と連携する」を押してください。',
  token: 'BUYMA から鍵を受け取れませんでした。Client ID・Client Secret と、BUYMA Partners に登録した Callback URL が下の表示と同じか確かめてください。',
  save: '保存できませんでした。時間をおいてもう一度お試しください。',
};

type Row = { env: string; client_id: string; access_token: string | null; connected_at: string | null };

const mask = (v: string) => (v.length <= 6 ? '＊＊＊' : `${v.slice(0, 4)}…${v.slice(-2)}`);

export default async function BuymaPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const { user } = await requireSession();
  const q = await searchParams;
  const h = await headers();
  const origin = `${h.get('x-forwarded-proto') || 'https'}://${h.get('x-forwarded-host') || h.get('host')}`;
  const cb = callbackUrl(origin);

  const { data } = await supabaseAdmin()
    .from('buyma_api_connections')
    .select('env, client_id, access_token, connected_at')
    .eq('user_id', user.id);
  const rows = new Map<BuymaEnv, Row>(((data ?? []) as Row[]).filter((r) => isBuymaEnv(r.env)).map((r) => [r.env as BuymaEnv, r]));

  let notice: string | null = null;
  if (q.error) notice = ERRORS[q.error] ?? 'うまくいきませんでした。もう一度お試しください。';
  if (q.error === 'token' && q.status) notice += `（番号 ${q.status}）`;
  if (isBuymaEnv(q.saved)) notice = `${BUYMA_ENV_LABELS[q.saved]}の Client ID と Client Secret を保存しました。次に「BUYMA と連携する」を押してください。`;
  if (isBuymaEnv(q.connected)) notice = `${BUYMA_ENV_LABELS[q.connected]}の BUYMA と連携できました。鍵はサーバーの中だけに保存してあります。`;
  if (isBuymaEnv(q.checked)) notice = `${BUYMA_ENV_LABELS[q.checked]}：${describeCheck(Number(q.status))}`;

  return (
    <>
      <h1>BUYMA 連携</h1>
      <p className="muted small">
        BUYMA の公式 API（パーソナルショッパー API）とつなぎます。在庫チェックで使います。BUYMA の画面を自動で操作することはありません。
      </p>
      {notice && <p className="notice">{notice}</p>}

      <div className="card">
        <h2>BUYMA Partners に登録する Callback URL</h2>
        <p className="small">アプリケーションを作るときに、この URL をそのまま入れてください（お試し・本番で同じです）。</p>
        <p>
          <code>{cb}</code> <CopyButton text={cb} />
        </p>
      </div>

      <div className="grid grid-2">
        {BUYMA_ENVS.map((env) => {
          const row = rows.get(env);
          return (
            <div className="card" key={env}>
              <h2>{BUYMA_ENV_LABELS[env]}</h2>
              <p className="small">
                状態：
                {!row ? '未設定' : row.access_token ? `連携済み（${new Date(row.connected_at ?? '').toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' })}）` : '番号を保存済み（まだ連携していません）'}
                {row && <span className="muted">　Client ID：{mask(row.client_id)}</span>}
              </p>
              {env === 'production' && (
                <p className="hint">
                  本番の連携は、在庫チェックの準備ができてからにしてください。BUYMA の規約では、鍵を受け取ってから6か月以上使わないと、連携が止められることがあります。
                </p>
              )}

              <form action={saveClient}>
                <input type="hidden" name="env" value={env} />
                <label htmlFor={`cid-${env}`}>Client ID</label>
                {/* ログイン画面と勘違いしたブラウザが、メールアドレスやパスワードを勝手に入れないようにする
                    （パスワード欄を使わず、文字を伏せ字で見せるだけにする） */}
                <input id={`cid-${env}`} name="buyma_client_id" type="text" autoComplete="off" spellCheck={false} data-1p-ignore data-lpignore="true" required />
                <label htmlFor={`cs-${env}`}>Client Secret</label>
                <input
                  id={`cs-${env}`}
                  name="buyma_client_secret"
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  data-1p-ignore
                  data-lpignore="true"
                  style={{ WebkitTextSecurity: 'disc' } as React.CSSProperties}
                  required
                />
                <p className="hint">保存した Client Secret は、この画面にも表示しません。入れ直すと、前の連携は使えなくなります。</p>
                <p>
                  <button className="btn">{row ? '入れ直して保存する' : '保存する'}</button>
                </p>
              </form>

              {row && (
                <p>
                  <a className="btn" href={`/api/buyma/connect?env=${env}`}>
                    BUYMA と連携する
                  </a>
                </p>
              )}
              {row?.access_token && (
                <form action={testConnection}>
                  <input type="hidden" name="env" value={env} />
                  <button className="btn">連携できているか確かめる</button>
                  <p className="hint">BUYMA の取引一覧を1件読むだけです。商品や在庫は変わりません。</p>
                </form>
              )}
            </div>
          );
        })}
      </div>
    </>
  );
}
