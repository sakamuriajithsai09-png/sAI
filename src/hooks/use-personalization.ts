import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/components/jarvis/AuthProvider';
import { getPersonalization, savePersonalization } from '@/lib/jarvis-cloud';
import type { Personalization } from '@/lib/jarvis-personalization';
import { useRef } from 'react';

export function usePersonalization() {
  const { user, loading } = useAuth();
  const userId = loading ? undefined : user?.id;
  const currentId = useRef(userId);
  currentId.current = userId;
  const client = useQueryClient();
  const query = useQuery({
    queryKey: ['personalization', userId],
    queryFn: () => {
      if (!userId) throw new Error('Please sign in first.');
      return getPersonalization(userId);
    },
    enabled: !!userId, retry: false, staleTime: 30_000,
  });
  async function save(settings: Personalization) {
    const owner = userId;
    if (!owner || currentId.current !== owner) throw new Error('Please sign in first.');
    const saved = await savePersonalization(owner, settings);
    if (currentId.current !== owner) throw new Error('The signed-in account changed.');
    client.setQueryData(['personalization', owner], saved);
    return saved;
  }
  return { userId, authLoading: loading, query, save, // Reading data here makes React Query re-render when a save changes it.
    ready: !!userId && query.isSuccess && !query.isError && query.data !== undefined };
}