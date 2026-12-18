import { describe, expect, it, vi } from 'vitest';

const getUserById = vi.fn();
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({ auth: { admin: { getUserById } } }),
}));

import { accountActive, isOwnerEmail, ownerEmails, planName, type Profile } from '@/lib/account';

const profile = (over: Partial<Profile>): Profile =>
  ({ id: 'u1', email: 'owner@example.com', plan: 'trial', trial_ends_at: '2000-01-01T00:00:00Z', subscription_status: null, ...over }) as Profile;

describe('運営者（制限なし）', () => {
  it('OWNER_EMAILS をカンマ・空白で区切り、大文字小文字を気にせず比べる', () => {
    expect(ownerEmails(' Owner@Example.com, b@example.com ')).toEqual(['owner@example.com', 'b@example.com']);
    expect(isOwnerEmail('OWNER@example.com', 'owner@example.com')).toBe(true);
    expect(isOwnerEmail('other@example.com', 'owner@example.com')).toBe(false);
    expect(isOwnerEmail('', '')).toBe(false);
    expect(ownerEmails(undefined)).toEqual([]);
  });

  it('お試しが終わっていても、確認済みの運営者なら使える', async () => {
    vi.stubEnv('OWNER_EMAILS', 'owner@example.com');
    getUserById.mockResolvedValueOnce({ data: { user: { email: 'owner@example.com', email_confirmed_at: '2026-01-01' } } });
    expect(await accountActive(profile({ id: 'u-confirmed' }))).toBe(true);
    expect(planName(profile({}))).toBe('運営者（無制限）');
  });

  it('メールアドレスが未確認なら運営者として扱わない', async () => {
    vi.stubEnv('OWNER_EMAILS', 'owner@example.com');
    getUserById.mockResolvedValueOnce({ data: { user: { email: 'owner@example.com', email_confirmed_at: null } } });
    expect(await accountActive(profile({ id: 'u-unconfirmed' }))).toBe(false);
  });

  it('運営者でなければ、今までどおりお試しの期限で判定する', async () => {
    vi.stubEnv('OWNER_EMAILS', 'owner@example.com');
    expect(await accountActive(profile({ id: 'u2', email: 'someone@example.com' }))).toBe(false);
    expect(await accountActive(profile({ id: 'u3', email: 'someone@example.com', trial_ends_at: '2999-01-01T00:00:00Z' }))).toBe(true);
  });
});
