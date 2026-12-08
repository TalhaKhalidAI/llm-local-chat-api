import { useQuery } from '@tanstack/react-query';
import { http } from '../http/https';
import { authPermissionsSchema, authProfileSchema } from './schema';

export function useAuthSessionQuery() {
  return useQuery({
    queryKey: ['auth', 'session'],
    queryFn: async () => {
      const [profile, permissions] = await Promise.all([
        http.get<unknown>('/app/v1/users/me'),
        http.get<unknown>('/app/v1/users/me/permissions'),
      ]);
      return {
        profile: authProfileSchema.parse(profile),
        permissions: authPermissionsSchema.parse(permissions),
      };
    },
  });
}
