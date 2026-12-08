import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { http } from '../../api/http/https';
import { projectListSchema, projectSchema, type ProjectApi } from './schema';

const PROJECTS_ENDPOINT = '/app/v1/projects/';
const projectKeys = {
  all: ['projects'] as const,
  list: (search?: string) => ['projects', 'list', search ?? ''] as const,
  detail: (id: string) => ['projects', 'detail', id] as const,
};

export function useProjectsQuery(search?: string) {
  return useQuery({
    queryKey: projectKeys.list(search),
    queryFn: async () => {
      const response = await http.get<unknown>(PROJECTS_ENDPOINT, {
        params: { skip: 0, limit: 100, ...(search ? { search } : {}) },
      });
      return projectListSchema.parse(response);
    },
  });
}

export function useProjectQuery(projectId?: string) {
  return useQuery({
    queryKey: projectId ? projectKeys.detail(projectId) : ['projects', 'detail', null],
    enabled: Boolean(projectId),
    queryFn: async () => {
      if (!projectId) throw new Error('A project ID is required.');
      return projectSchema.parse(
        await http.get<unknown>(`${PROJECTS_ENDPOINT}${encodeURIComponent(projectId)}`),
      );
    },
  });
}

export function useCreateProjectMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (name: string) => {
      const response = await http.post<unknown>(PROJECTS_ENDPOINT, { name });
      return projectSchema.parse(response);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: projectKeys.all }),
  });
}

export function useUpdateProjectMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, name, customInstructions }: {
      id: string;
      name: string;
      customInstructions: string;
    }) => {
      const response = await http.put<unknown>(`${PROJECTS_ENDPOINT}${id}`, {
        name,
        custom_instructions: customInstructions || null,
      });
      return projectSchema.parse(response);
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: projectKeys.all }),
        queryClient.invalidateQueries({ queryKey: ['admin-projects'] }),
      ]);
    },
  });
}

export function useDeleteProjectMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => http.delete(`${PROJECTS_ENDPOINT}${id}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: projectKeys.all }),
  });
}

export function projectToRow(project: ProjectApi) {
  return {
    id: project.id,
    name: project.name,
    chats: String(project.conversation_count),
    updated: project.updated_at,
    customInstructions: project.custom_instructions ?? '',
  };
}
