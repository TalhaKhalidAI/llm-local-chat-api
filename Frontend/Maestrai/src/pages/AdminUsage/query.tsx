import { useUsageQuery } from '../Usage/query';

export function useAdminUsageQuery(filters: {
  model?: string;
  startAt?: string;
  endAt?: string;
}) {
  return useUsageQuery({ ...filters, allUsers: true });
}

export function adminUsageEntryToRow(entry: {
  id: number;
  user_id: number;
  model: string;
  conversation_id?: string | null;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  request_id: string;
}) {
  return {
    id: String(entry.id),
    user: `User ${entry.user_id}`,
    model: entry.model,
    conversation: entry.conversation_id ?? 'Standalone',
    prompt: String(entry.prompt_tokens),
    completion: String(entry.completion_tokens),
    total: String(entry.total_tokens),
    requestId: entry.request_id,
  };
}
