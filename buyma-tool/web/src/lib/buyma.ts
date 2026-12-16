/**
 * BUYMA パーソナルショッパー API（公式）とのやりとり。
 * 仕様：https://specification.personal-shopper-api.buyma.com/oauth/obtain_access_token/
 *
 * 守ること
 * - Client Secret とアクセストークンはサーバーの中だけで使う。画面・ログ・エラー文には出さない
 * - BUYMA の画面は自動で操作しない（公式 API だけを使う）
 */
import { randomBytes, timingSafeEqual } from 'node:crypto';

export type BuymaEnv = 'sandbox' | 'production';
export const BUYMA_ENVS: BuymaEnv[] = ['sandbox', 'production'];
export const BUYMA_ENV_LABELS: Record<BuymaEnv, string> = { sandbox: 'お試し（サンドボックス）', production: '本番' };

const ENDPOINTS: Record<BuymaEnv, string> = {
  production: 'https://personal-shopper-api.buyma.com',
  sandbox: 'https://sandbox.personal-shopper-api.buyma.com',
};

export const isBuymaEnv = (v: unknown): v is BuymaEnv => v === 'sandbox' || v === 'production';
export const buymaEndpoint = (env: BuymaEnv) => ENDPOINTS[env];

/** BUYMA Partners の「Callback URL」に登録するアドレス（お試し・本番で共通） */
export const CALLBACK_PATH = '/api/buyma/callback';
export const callbackUrl = (origin: string) => origin.replace(/\/$/, '') + CALLBACK_PATH;

/** 連携の途中で使う cookie（BUYMA から戻ってきたときに、こちらが始めた連携かを確かめる） */
export const STATE_COOKIE = 'buyma_oauth_state';
export const STATE_MAX_AGE_SEC = 600; // BUYMA の code の有効期限（10分）に合わせる

export function newState(): string {
  return randomBytes(24).toString('hex');
}

/** cookie の中身は「env.state」 */
export const packState = (env: BuymaEnv, state: string) => `${env}.${state}`;
export function unpackState(v: string | undefined): { env: BuymaEnv; state: string } | null {
  if (!v) return null;
  const i = v.indexOf('.');
  const env = v.slice(0, i);
  const state = v.slice(i + 1);
  return isBuymaEnv(env) && /^[0-9a-f]{48}$/.test(state) ? { env, state } : null;
}

export function sameState(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function authorizeUrl(env: BuymaEnv, clientId: string, redirectUri: string, state: string): string {
  const u = new URL('/oauth/authorize', ENDPOINTS[env]);
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('client_id', clientId);
  u.searchParams.set('redirect_uri', redirectUri);
  u.searchParams.set('state', state);
  return u.toString();
}

export type TokenResult = { ok: true; accessToken: string; refreshToken: string | null } | { ok: false; status: number };

/** BUYMA から受け取った code を、アクセストークンに取り替える（トークンは無期限） */
export async function exchangeCode(
  env: BuymaEnv,
  p: { code: string; clientId: string; clientSecret: string; redirectUri: string },
  fetchImpl: typeof fetch = fetch
): Promise<TokenResult> {
  let res: Response;
  try {
    res = await fetchImpl(`${ENDPOINTS[env]}/oauth/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        code: p.code,
        client_id: p.clientId,
        client_secret: p.clientSecret,
        grant_type: 'authorization_code',
        redirect_uri: p.redirectUri,
      }),
      cache: 'no-store',
    });
  } catch {
    return { ok: false, status: 0 };
  }
  if (!res.ok) return { ok: false, status: res.status };
  const body = (await res.json().catch(() => null)) as { access_token?: unknown; refresh_token?: unknown } | null;
  if (!body || typeof body.access_token !== 'string' || !body.access_token) return { ok: false, status: res.status };
  return {
    ok: true,
    accessToken: body.access_token,
    refreshToken: typeof body.refresh_token === 'string' ? body.refresh_token : null,
  };
}

/**
 * 連携できているかの確認。データを変えない「取引一覧」を1件だけ読む。
 * 返すのは HTTP の番号だけ（中身は使わない）
 */
export async function checkConnection(env: BuymaEnv, accessToken: string, fetchImpl: typeof fetch = fetch): Promise<number> {
  try {
    const res = await fetchImpl(`${ENDPOINTS[env]}/api/v1/orders.json?page=1&per_page=1`, {
      headers: { 'X-Buyma-Personal-Shopper-Api-Access-Token': accessToken },
      cache: 'no-store',
    });
    return res.status;
  } catch {
    return 0;
  }
}

/** 確認結果の番号を、画面に出す日本語にする */
export function describeCheck(status: number): string {
  if (status >= 200 && status < 300) return '連携できています（BUYMA から正しく返事がありました）';
  if (status === 401 || status === 403) return '鍵が使えませんでした。もう一度「BUYMA と連携する」からやり直してください';
  if (status === 429) return 'BUYMA の回数の上限に達しています。時間をおいて確かめてください';
  if (status === 0) return 'BUYMA につながりませんでした。時間をおいて確かめてください';
  return `BUYMA から思わぬ返事がありました（番号 ${status}）`;
}
