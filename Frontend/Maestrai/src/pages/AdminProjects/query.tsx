import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { http } from '../../api/http/https';
import { projectSchema } from '../Projects/schema';
import { adminProjectListSchema } from './schema';

export function useAdminProjectsQuery(tab: 'active' | 'trash', allUsers: boolean) {
  return useQuery({
    queryKey: ['admin-projects', tab, allUsers],
    queryFn: async () => {
      const path = tab === 'trash'
        ? '/app/v1/projects/deleted/list'
        : '/app/v1/projects/';
      const response = await http.get<unknown>(path, {
        params: { skip: 0, limit: 100, ...(allUsers ? { all_users: true } : {}) },
      });
      return adminProjectListSchema.parse(response);
    },
  });
}

export function useCreateAdminProjectMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (name: string) =>
      projectSchema.parse(await http.post<unknown>('/app/v1/projects/', { name })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['admin-projects'] }),
  });
}

export function useAdminProjectActionMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'restore' | 'delete' | 'delete_forever' }) =>
      action === 'restore'
        ? http.post(`/app/v1/projects/${id}/restore`)
        : http.delete(`/app/v1/projects/${id}`, {
            params: { hard_delete: action === 'delete_forever' },
          }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['admin-projects'] }),
  });
}

export function adminProjectToRow(project: {
  id: string;
  user_id: number;
  name: string;
  conversation_count: number;
  updated_at: string;
}, status: 'active' | 'trash') {
  return {
    id: project.id,
    user: `User ${project.user_id}`,
    name: project.name,
    chats: String(project.conversation_count),
    updated: project.updated_at,
    status,
  };
}
