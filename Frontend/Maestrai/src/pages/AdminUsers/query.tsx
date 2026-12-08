import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { http } from '../../api/http/https';
import { useAuthStore } from '../../store/authStore';
import { syncUserPermissions } from '../Login/query';
import {
  adminUserListSchema,
  adminUserSchema,
  assignedPermissionsSchema,
  permissionCatalogSchema,
  tempTokenSchema,
} from './schema';

const userKeys = {
  all: ['admin-users'] as const,
  list: (tab: string) => ['admin-users', tab] as const,
  permissions: (id: number) => ['admin-user-permissions', id] as const,
};

export function useAdminUsersQuery(tab: 'active' | 'deleted') {
  return useQuery({
    queryKey: userKeys.list(tab),
    queryFn: async () => {
      const path = tab === 'deleted' ? '/app/v1/users/deleted/list' : '/app/v1/users/';
      const response = await http.get<unknown>(path, { params: { skip: 0, limit: 500 } });
      return adminUserListSchema.parse(response);
    },
  });
}

export function useUserPermissionsQuery(userId?: number) {
  return useQuery({
    queryKey: userId ? userKeys.permissions(userId) : ['admin-user-permissions', null],
    enabled: userId !== undefined,
    queryFn: async () => {
      const response = await http.get<unknown>('/app/v1/admin/users/permissions', {
        params: { user_id: userId },
      });
      return assignedPermissionsSchema.parse(response);
    },
  });
}

export function usePermissionCatalogQuery(enabled = true) {
  return useQuery({
    queryKey: ['permission-catalog'],
    enabled,
    queryFn: async () => permissionCatalogSchema.parse(
      await http.get<unknown>('/app/v1/admin/get_all_permissions'),
    ),
  });
}

function useInvalidateUserLists() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: userKeys.all });
}

export function useUpdateUserStatusMutation() {
  const invalidate = useInvalidateUserLists();
  return useMutation({
    mutationFn: ({ userId, activate }: { userId: number; activate: boolean }) =>
      http.post(`/app/v1/users/${userId}/${activate ? 'activate' : 'deactivate'}`),
    onSuccess: invalidate,
  });
}

export function useDeleteUserMutation() {
  const invalidate = useInvalidateUserLists();
  return useMutation({
    mutationFn: ({ userId, hardDelete = false }: { userId: number; hardDelete?: boolean }) =>
      http.delete(`/app/v1/users/${userId}`, { params: { hard_delete: hardDelete } }),
    onSuccess: invalidate,
  });
}

export function useRestoreUserMutation() {
  const invalidate = useInvalidateUserLists();
  return useMutation({
    mutationFn: (userId: number) => http.post(`/app/v1/users/${userId}/restore`),
    onSuccess: invalidate,
  });
}

export function useResetUserPasswordMutation() {
  return useMutation({
    mutationFn: ({ userId, password }: { userId: number; password: string }) =>
      http.post(`/app/v1/users/${userId}/reset-password`, { new_password: password }),
  });
}

export function useSaveUserPermissionsMutation() {
  const queryClient = useQueryClient();
  const currentUserId = useAuthStore((state) => state.user?.id);
  return useMutation({
    mutationFn: async (payload: {
      user_id: number;
      permissions: Record<string, boolean>;
      referred_account_ids?: number[];
    }) => {
      const result = await http.post<unknown>('/app/v1/admin/set_permissions', payload, { skipToast: true });
      return assignedPermissionsSchema.parse(result);
    },
    onSuccess: async (_result, variables) => {
      await queryClient.invalidateQueries({ queryKey: userKeys.all });
      await queryClient.invalidateQueries({ queryKey: userKeys.permissions(variables.user_id) });
      if (String(currentUserId) === String(variables.user_id)) {
        await syncUserPermissions();
        await queryClient.invalidateQueries({ queryKey: ['auth', 'session'] });
      }
    },
  });
}

export function useTemporaryTokenMutation() {
  return useMutation({
    mutationFn: async ({ userId, minutes }: { userId: number; minutes: number }) =>
      tempTokenSchema.parse(await http.post<unknown>(
        `/app/v1/admin/account/temp_token/${userId}`,
        undefined,
        { params: { expires_minutes: minutes }, skipToast: true },
      )),
  });
}

export function adminUserToRow(user: {
  id: number;
  username: string;
  email: string;
  user_role: string;
  disabled: boolean;
}, deleted: boolean) {
  return {
    id: String(user.id),
    userId: user.id,
    username: user.username,
    email: user.email,
    role: user.user_role,
    status: deleted ? 'Deleted' as const : user.disabled ? 'Disabled' as const : 'Active' as const,
  };
}

export { adminUserSchema };
