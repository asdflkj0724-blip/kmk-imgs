import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  authorizeUrl,
  callbackUrl,
  checkConnection,
  describeCheck,
  exchangeCode,
  newState,
  packState,
  sameState,
  unpackState,
} from '@/lib/buyma';

describe('BUYMA 公式 API：鍵の受け取りの道具', () => {
  it('認証画面の URL は公式の書き方どおり（お試しと本番で行き先が違う）', () => {
    const u = new URL(authorizeUrl('sandbox', 'CID', 'https://rakushuppin.vercel.app/api/buyma/callback', 'abc'));
    expect(u.origin).toBe('https://sandbox.personal-shopper-api.buyma.com');
    expect(u.pathname).toBe('/oauth/authorize');
    expect(Object.fromEntries(u.searchParams)).toEqual({
      response_type: 'code',
      client_id: 'CID',
      redirect_uri: 'https://rakushuppin.vercel.app/api/buyma/callback',
      state: 'abc',
    });
    expect(new URL(authorizeUrl('production', 'CID', 'x', 'y')).origin).toBe('https://personal-shopper-api.buyma.com');
  });

  it('Callback URL は末尾の / があってもなくても同じ', () => {
    expect(callbackUrl('https://rakushuppin.vercel.app/')).toBe('https://rakushuppin.vercel.app/api/buyma/callback');
  });

  it('連携の合言葉（state）は毎回ちがい、cookie から正しく読み戻せる', () => {
    const a = newState();
    expect(a).toMatch(/^[0-9a-f]{48}$/);
    expect(newState()).not.toBe(a);
    expect(unpackState(packState('sandbox', a))).toEqual({ env: 'sandbox', state: a });
    expect(unpackState('test.' + a)).toBeNull();
    expect(unpackState('sandbox.short')).toBeNull();
    expect(unpackState(undefined)).toBeNull();
    expect(sameState(a, a)).toBe(true);
    expect(sameState(a, newState())).toBe(false);
    expect(sameState(a, 'x')).toBe(false);
  });

  it('code を鍵に取り替える：公式どおりの中身を送り、鍵を受け取る', async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ access_token: 'AT', refresh_token: 'RT' }), { status: 200 }));
    const r = await exchangeCode('sandbox', { code: 'C', clientId: 'I', clientSecret: 'S', redirectUri: 'R' }, f as unknown as typeof fetch);
    expect(r).toEqual({ ok: true, accessToken: 'AT', refreshToken: 'RT' });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://sandbox.personal-shopper-api.buyma.com/oauth/token');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({ code: 'C', client_id: 'I', client_secret: 'S', grant_type: 'authorization_code', redirect_uri: 'R' });
  });

  it('BUYMA が断ったら失敗として返す（鍵がない返事も失敗）', async () => {
    const no = vi.fn(async () => new Response('{"error":"invalid_grant"}', { status: 400 }));
    expect(await exchangeCode('sandbox', { code: 'C', clientId: 'I', clientSecret: 'S', redirectUri: 'R' }, no as unknown as typeof fetch)).toEqual({ ok: false, status: 400 });
    const empty = vi.fn(async () => new Response('{}', { status: 200 }));
    expect(await exchangeCode('sandbox', { code: 'C', clientId: 'I', clientSecret: 'S', redirectUri: 'R' }, empty as unknown as typeof fetch)).toEqual({ ok: false, status: 200 });
    const down = vi.fn(async () => {
      throw new Error('network');
    });
    expect(await exchangeCode('sandbox', { code: 'C', clientId: 'I', clientSecret: 'S', redirectUri: 'R' }, down as unknown as typeof fetch)).toEqual({ ok: false, status: 0 });
  });

  it('連携の確認は、取引一覧を1件読むだけ（公式のヘッダー名で鍵を送る）', async () => {
    const f = vi.fn(async () => new Response('[]', { status: 200 }));
    expect(await checkConnection('production', 'AT', f as unknown as typeof fetch)).toBe(200);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://personal-shopper-api.buyma.com/api/v1/orders.json?page=1&per_page=1');
    expect(init.method ?? 'GET').toBe('GET');
    expect((init.headers as Record<string, string>)['X-Buyma-Personal-Shopper-Api-Access-Token']).toBe('AT');
    expect(describeCheck(200)).toContain('連携できています');
    expect(describeCheck(401)).toContain('やり直して');
    expect(describeCheck(429)).toContain('上限');
  });
});

// ---- Callback URL（BUYMA から戻ってくるところ）----
const getUser = vi.fn();
const cookieValue = { current: undefined as string | undefined };
const single = vi.fn();
const update = vi.fn();
const updateEq2 = vi.fn();

vi.mock('@/lib/supabase/server', () => ({ supabaseServer: async () => ({ auth: { getUser } }) }));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => (cookieValue.current ? { value: cookieValue.current } : undefined) }) }));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from: () => ({
      select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: single }) }) }),
      update: (v: unknown) => {
        update(v);
        return { eq: () => ({ eq: updateEq2 }) };
      },
    }),
  }),
}));

describe('BUYMA から戻ってきたとき（Callback）', async () => {
  const { GET } = await import('@/app/api/buyma/callback/route');
  const state = 'a'.repeat(48);
  const call = (q: string) => GET(new Request(`https://rakushuppin.vercel.app/api/buyma/callback?${q}`));
  const location = (r: Response) => new URL(r.headers.get('location')!).search;

  beforeEach(() => {
    vi.unstubAllGlobals();
    getUser.mockReset().mockResolvedValue({ data: { user: { id: 'u1' } } });
    cookieValue.current = `sandbox.${state}`;
    single.mockReset().mockResolvedValue({ data: { client_id: 'I', client_secret: 'S' } });
    update.mockReset();
    updateEq2.mockReset().mockResolvedValue({ error: null });
  });

  it('正しく戻ってきたら、鍵を保存して連携済みの画面へ（鍵は URL に出さない）', async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ access_token: 'SECRET_AT', refresh_token: 'RT' }), { status: 200 }));
    vi.stubGlobal('fetch', f);
    const r = await call(`code=C&state=${state}`);
    expect(location(r)).toBe('?connected=sandbox');
    expect(r.headers.get('location')).not.toContain('SECRET_AT');
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ access_token: 'SECRET_AT', refresh_token: 'RT' }));
    expect(JSON.parse((f.mock.calls[0] as unknown as [string, RequestInit])[1].body as string).redirect_uri).toBe(
      'https://rakushuppin.vercel.app/api/buyma/callback'
    );
  });

  it('合言葉が違う・cookie がないときは、BUYMA に問い合わせずに断る', async () => {
    const f = vi.fn();
    vi.stubGlobal('fetch', f);
    expect(location(await call(`code=C&state=${'b'.repeat(48)}`))).toBe('?error=state');
    cookieValue.current = undefined;
    expect(location(await call(`code=C&state=${state}`))).toBe('?error=state');
    expect(f).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it('ログインしていない・取りやめた・鍵をもらえなかったときは保存しない', async () => {
    getUser.mockResolvedValueOnce({ data: { user: null } });
    expect(location(await call(`code=C&state=${state}`))).toBe('?error=login');
    expect(location(await call(`error=access_denied&state=${state}`))).toBe('?error=denied');
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 401 })));
    expect(location(await call(`code=C&state=${state}`))).toBe('?error=token&status=401&env=sandbox');
    expect(update).not.toHaveBeenCalled();
  });
});
