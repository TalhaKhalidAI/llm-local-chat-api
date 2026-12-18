import { useMutation, useQueryClient, useQueries } from '@tanstack/react-query';
import { http } from '../../api/http/https';
import { memoryListSchema, memorySearchSchema, type MemoryEntryApi } from './schema';
import type { MemoryCollection } from './types';

interface MemoryQueryInput {
  collection: MemoryCollection;
  scope: 'mine' | 'assigned' | 'everyone';
  query: string;
  userIds: Array<number | string | null>;
}

async function fetchMemory({
  collection,
  query,
  userId,
}: {
  collection: MemoryCollection;
  query: string;
  userId: number | string | null;
}) {
  const params = {
    collection,
    limit: 100,
    ...(userId !== null ? { user_id: String(userId) } : {}),
  };
  if (query.trim()) {
    const response = await http.get<unknown>('/app/v1/history/search', {
      params: { ...params, q: query.trim(), n_results: 20 },
    });
    return memorySearchSchema.parse(response).results;
  }
  const response = await http.get<unknown>('/app/v1/history', { params });
  return memoryListSchema.parse(response).items;
}

export function useMemoryQueries(input: MemoryQueryInput) {
  return useQueries({
    queries: input.userIds.map((userId) => ({
      queryKey: ['memory', input.collection, input.scope, userId, input.query],
      queryFn: () => fetchMemory({
        collection: input.collection,
        query: input.query,
        userId,
      }),
      enabled: input.userIds.length > 0,
    })),
  });
}

export function memoryEntryToRow(entry: MemoryEntryApi, collection: MemoryCollection) {
  const metadata = entry.metadata;
  const metadataText = (key: string) => {
    const value = metadata[key];
    return typeof value === 'string' || typeof value === 'number' ? String(value) : '';
  };
  const sessionId = metadataText('session_id') || entry.id;
  return {
    id: sessionId,
    session: sessionId,
    text: entry.document,
    source: metadataText('source') || metadataText('filename') || collection,
    added: metadataText('timestamp') || metadataText('created_at') || '',
    collection,
  };
}

export function useDeleteMemoryMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ sessionId, collection }: { sessionId: string; collection: MemoryCollection }) =>
      http.delete(`/app/v1/history/${encodeURIComponent(sessionId)}`, {
        params: { collection, include_sql: false },
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['memory'] }),
  });
}

export function useDeleteCollectionMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ collection, userId, hardDelete, includeSql }: {
      collection: MemoryCollection;
      userId: number | string;
      hardDelete: boolean;
      includeSql: boolean;
    }) => http.delete('/app/v1/history', {
      params: {
        collection,
        user_id: userId,
        include_sql: includeSql,
        hard_delete: hardDelete,
      },
    }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['memory'] }),
  });
}
