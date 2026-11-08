import { describe, expect, it, vi } from 'vitest';
import { signOutSafely } from '@/lib/auth-actions';

describe('sign-out privacy', () => {
  it('cancels and clears private queries before sign-out and navigation', async () => {
    const order: string[] = [];
    await signOutSafely({
      cancelQueries: async () => { order.push('cancel'); },
      clear: () => { order.push('clear'); },
      signOut: async () => { order.push('signout'); return { error: null }; },
      navigate: async () => { order.push('navigate'); },
    });
    expect(order).toEqual(['cancel', 'clear', 'signout', 'navigate']);
  });
  it('does not claim sign-out through navigation if sign-out fails', async () => {
    const navigate = vi.fn();
    await expect(signOutSafely({ cancelQueries: async () => {}, clear: () => {}, signOut: async () => ({ error: new Error('offline') }), navigate })).rejects.toThrow('offline');
    expect(navigate).not.toHaveBeenCalled();
  });
});