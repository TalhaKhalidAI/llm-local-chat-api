import { useQuery } from '@tanstack/react-query';
import { http } from '../../api/http/https';
import { usageListSchema, usageSummarySchema } from './schema';

export interface UsageFilters {
  model?: string;
  startAt?: string;
  endAt?: string;
  allUsers?: boolean;
}

export function useUsageQuery(filters: UsageFilters) {
  const params = {
    skip: 0,
    limit: 500,
    ...(filters.model ? { model: filters.model } : {}),
    ...(filters.startAt ? { start_at: filters.startAt } : {}),
    ...(filters.endAt ? { end_at: filters.endAt } : {}),
    ...(filters.allUsers ? { all_users: true } : {}),
  };
  const summaryParams = {
    ...(filters.startAt ? { start_at: filters.startAt } : {}),
    ...(filters.endAt ? { end_at: filters.endAt } : {}),
    ...(filters.allUsers ? { all_users: true } : {}),
  };

  return useQuery({
    queryKey: ['usage', filters],
    queryFn: async () => {
      const [listResponse, summaryResponse] = await Promise.all([
        http.get<unknown>('/app/v1/usage/', { params }),
        http.get<unknown>('/app/v1/usage/summary', { params: summaryParams }),
      ]);
      return {
        list: usageListSchema.parse(listResponse),
        summary: usageSummarySchema.parse(summaryResponse),
      };
    },
  });
}

export function usageEntryToRow(entry: {
  id: number;
  model: string;
  created_at: string;
  conversation_id?: string | null;
  prompt_tokens: number;
  completion_tokens: number;
  request_id: string;
}) {
  return {
    id: String(entry.id),
    model: entry.model,
    when: entry.created_at,
    conversation: entry.conversation_id ?? 'Standalone',
    prompt: String(entry.prompt_tokens),
    completion: String(entry.completion_tokens),
    requestId: entry.request_id,
  };
}
