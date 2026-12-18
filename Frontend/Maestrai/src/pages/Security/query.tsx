import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { http } from '../../api/http/https';
import {
  mfaEnrollmentSchema,
  mfaStatusSchema,
  securityProfileSchema,
} from './schema';

export function useSecurityProfileQuery() {
  return useQuery({
    queryKey: ['security-profile'],
    queryFn: async () => securityProfileSchema.parse(
      await http.get<unknown>('/app/v1/users/me'),
    ),
  });
}

export function useMfaStatusQuery() {
  return useQuery({
    queryKey: ['mfa-status'],
    queryFn: async () => mfaStatusSchema.parse(
      await http.get<unknown>('/app/v1/status'),
    ),
  });
}

function useRefreshSecurityData() {
  const queryClient = useQueryClient();
  return async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['security-profile'] }),
      queryClient.invalidateQueries({ queryKey: ['mfa-status'] }),
      queryClient.invalidateQueries({ queryKey: ['auth', 'session'] }),
    ]);
  };
}

export function useUpdateProfileMutation() {
  const refresh = useRefreshSecurityData();
  return useMutation({
    mutationFn: async ({ userId, fullName, email }: {
      userId: number;
      fullName: string;
      email: string;
    }) => securityProfileSchema.parse(await http.put<unknown>(
      `/app/v1/users/${userId}`,
      { full_name: fullName || null, email },
      { skipToast: true },
    )),
    onSuccess: refresh,
  });
}

export function useChangePasswordMutation() {
  return useMutation({
    mutationFn: ({ oldPassword, newPassword }: { oldPassword: string; newPassword: string }) =>
      http.post('/app/v1/users/change-password', {
        old_password: oldPassword,
        new_password: newPassword,
      }, { skipToast: true }),
  });
}

export function useStartMfaEnrollmentMutation() {
  return useMutation({
    mutationFn: async (method: 'totp' | 'email') =>
      mfaEnrollmentSchema.parse(await http.post<unknown>(
        '/app/v1/enroll/start',
        { method },
        { skipToast: true },
      )),
  });
}

export function useConfirmMfaEnrollmentMutation() {
  const refresh = useRefreshSecurityData();
  return useMutation({
    mutationFn: (payload: { method: 'totp' | 'email'; code: string }) =>
      http.post('/app/v1/enroll/verify', payload, { skipToast: true }),
    onSuccess: refresh,
  });
}

export function useDisableMfaMutation() {
  const refresh = useRefreshSecurityData();
  return useMutation({
    mutationFn: (payload: { password: string; code?: string }) =>
      http.post('/app/v1/disable', payload, { skipToast: true }),
    onSuccess: refresh,
  });
}
