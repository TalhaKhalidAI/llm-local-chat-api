import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { http } from '../http/https';
import { useAuthStore } from '../../store/authStore';

export interface LogoutPayload {
  refresh_token?: string | null;
  logout_everywhere?: boolean;
}

export interface LogoutResponse {
  message: string;
}

const LOGOUT_URL = '/app/v1/users/logout';

export function useLogoutMutation() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const refreshToken = useAuthStore((s) => s.refreshToken);
  const clearAuth = useAuthStore((s) => s.logout);

  return useMutation<LogoutResponse, unknown, { logoutEverywhere?: boolean } | void>({
    mutationFn: async (params) => {
      const body: LogoutPayload = {
        refresh_token: refreshToken ?? null,
        logout_everywhere: params?.logoutEverywhere ?? false,
      };
      return http.post<LogoutResponse>(LOGOUT_URL, body, { skipToast: true });
    },
    onSettled: () => {
      clearAuth();
      queryClient.clear();
      navigate('/login', { replace: true });
    },
  });
}