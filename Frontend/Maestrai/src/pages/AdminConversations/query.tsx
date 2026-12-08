import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { http } from '../../api/http/https';
import { adminUserListSchema } from '../AdminUsers/schema';
import { adminConversationListSchema, conversationMessagesSchema } from './schema';

export function useAdminConversationQuery({
  deleted,
  userId,
  projectId,
}: {
  deleted: boolean;
  userId?: number;
  projectId?: string;
}) {
  return useQuery({
    queryKey: ['admin-conversations', deleted, userId, projectId],
    queryFn: async () => {
      const path = deleted
        ? '/app/v1/conversations/deleted/list'
        : '/app/v1/conversations/';
      const response = await http.get<unknown>(path, {
        params: {
          skip: 0,
          limit: 100,
          ...(userId ? { user_id: userId } : { all_users: true }),
          ...(!deleted && projectId ? { project_id: projectId } : {}),
          ...(!deleted ? { include_archived: true } : {}),
        },
      });
      return adminConversationListSchema.parse(response);
    },
  });
}

export function useAdminConversationUsersQuery() {
  return useQuery({
    queryKey: ['admin-conversation-users'],
    queryFn: async () => adminUserListSchema.parse(
      await http.get<unknown>('/app/v1/users/', { params: { skip: 0, limit: 500 } }),
    ),
  });
}

export function useAdminConversationMessagesQuery(conversationId?: string) {
  return useQuery({
    queryKey: ['admin-conversation-messages', conversationId],
    enabled: Boolean(conversationId),
    queryFn: async () => conversationMessagesSchema.parse(
      await http.get<unknown>(`/app/v1/messages/conversation/${conversationId}`),
    ),
  });
}

export function useAdminConversationActionMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'restore' | 'delete' | 'delete_forever' }) =>
      action === 'restore'
        ? http.post(`/app/v1/conversations/${id}/restore`)
        : http.delete(`/app/v1/conversations/${id}`, {
            params: { hard_delete: action === 'delete_forever' },
          }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['admin-conversations'] }),
  });
}

export function adminConversationToRow(conversation: {
  id: string;
  user_id: number;
  project_id?: string | null;
  title: string;
  message_count: number;
  updated_at: string;
  summary?: string | null;
}) {
  return {
    id: conversation.id,
    user: `User ${conversation.user_id}`,
    title: conversation.title,
    project: conversation.project_id ?? 'Standalone',
    msgs: String(conversation.message_count),
    updated: conversation.updated_at,
    previewPrompt: '',
    previewReply: conversation.summary ?? '',
    previewSteps: '',
  };
}
