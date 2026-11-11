import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { defaultPersonalization } from '@/lib/jarvis-personalization';
const mocks = vi.hoisted(() => ({
  auth: { user: { id: 'account-a' } as { id: string } | null, loading: false },
  get: vi.fn(), save: vi.fn(),
}));
vi.mock('@/components/jarvis/AuthProvider', () => ({ useAuth: () => mocks.auth }));
vi.mock('@/lib/jarvis-cloud', () => ({ getPersonalization: mocks.get, savePersonalization: mocks.save }));
import { usePersonalization } from '@/hooks/use-personalization';

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return { client, ...renderHook(() => usePersonalization(), { wrapper }) };
}

describe('Account-keyed personalization', () => {
  afterEach(() => cleanup());
  beforeEach(() => { mocks.auth = { user: { id: 'account-a' }, loading: false }; mocks.get.mockReset(); mocks.save.mockReset(); });
  it('loads without saving defaults', async () => {
    mocks.get.mockResolvedValue(defaultPersonalization);
    const { result } = setup();
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(mocks.get).toHaveBeenCalledWith('account-a');
    expect(mocks.save).not.toHaveBeenCalled();
  });
  it('saves then reads the updated account query', async () => {
    mocks.get.mockResolvedValue(defaultPersonalization);
    const changed = { ...defaultPersonalization, voiceEnabled: false };
    mocks.save.mockResolvedValue(changed);
    const { result } = setup();
    await waitFor(() => expect(result.current.ready).toBe(true));
    await act(async () => { await result.current.save(changed); });
    await waitFor(() => expect(result.current.query.data).toEqual(changed));
    expect(mocks.save).toHaveBeenCalledWith('account-a', changed);
  });
  it('does not expose account A data while account B loads or after logout', async () => {
    mocks.get.mockImplementation((id: string) => id === 'account-a' ? Promise.resolve({ ...defaultPersonalization, language: 'telugu' }) : new Promise(() => {}));
    const { result, rerender } = setup();
    await waitFor(() => expect(result.current.query.data?.language).toBe('telugu'));
    mocks.auth.user = { id: 'account-b' }; rerender();
    expect(result.current.query.data).toBeUndefined();
    expect(result.current.ready).toBe(false);
    mocks.auth.user = null; rerender();
    expect(result.current.query.data).toBeUndefined();
    expect(result.current.ready).toBe(false);
  });
  it('discards an old account save result after identity changes', async () => {
    mocks.get.mockResolvedValue(defaultPersonalization);
    let resolveSave: ((value: typeof defaultPersonalization) => void) | undefined;
    mocks.save.mockImplementation(() => new Promise(resolve => { resolveSave = resolve; }));
    const { result, rerender, client } = setup();
    await waitFor(() => expect(result.current.ready).toBe(true));
    const saveResult = result.current.save({ ...defaultPersonalization, voiceEnabled: false }).catch(error => error);
    mocks.auth.user = { id: 'account-b' }; rerender();
    await act(async () => { resolveSave?.({ ...defaultPersonalization, voiceEnabled: false }); await saveResult; });
    expect(await saveResult).toBeInstanceOf(Error);
    expect(client.getQueryData(['personalization', 'account-a'])).toEqual(defaultPersonalization);
  });
});