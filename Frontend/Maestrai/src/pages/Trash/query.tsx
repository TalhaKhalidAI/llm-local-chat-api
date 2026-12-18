import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { http } from '../../api/http/https';
import { deletedConversationsSchema, deletedProjectsSchema } from './schema';

export function useTrashQuery() {
  return useQuery({
    queryKey: ['trash'],
    queryFn: async () => {
      const [conversations, projects] = await Promise.all([
        http.get<unknown>('/app/v1/conversations/deleted/list', { params: { limit: 100 } }),
        http.get<unknown>('/app/v1/projects/deleted/list', { params: { limit: 100 } }),
      ]);
      return {
        conversations: deletedConversationsSchema.parse(conversations).conversations,
        projects: deletedProjectsSchema.parse(projects).projects,
      };
    },
  });
}

export function useRestoreTrashMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ kind, id }: { kind: 'conversations' | 'projects'; id: string }) =>
      http.post(`/app/v1/${kind}/${id}/restore`),
    onSuccess: async (_data, variables) => {
      await queryClient.invalidateQueries({ queryKey: ['trash'] });
      if (variables.kind === 'projects') {
        await queryClient.invalidateQueries({ queryKey: ['projects'] });
      }
    },
  });
}

export function useDeleteTrashMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ kind, id }: { kind: 'conversations' | 'projects'; id: string }) =>
      http.delete(`/app/v1/${kind}/${id}`, { params: { hard_delete: true } }),
    onSuccess: async (_data, variables) => {
      await queryClient.invalidateQueries({ queryKey: ['trash'] });
      if (variables.kind === 'projects') {
        await queryClient.invalidateQueries({ queryKey: ['projects'] });
      }
    },
  });
}
