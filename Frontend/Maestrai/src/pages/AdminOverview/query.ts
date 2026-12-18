import { useQuery } from '@tanstack/react-query';
import { http } from '../../api/http/https';
import { dashboardSchema } from './schema';

export function useAdminDashboardQuery(range: number, model?: string) {
  const endDate = new Date();
  const startDate = new Date(endDate);
  startDate.setDate(startDate.getDate() - range + 1);
  const dateParams = {
    start_at: startDate.toISOString(),
    end_at: endDate.toISOString(),
    all_users: true,
  };

  return useQuery({
    queryKey: ['admin-dashboard', range, model ?? 'all'],
    queryFn: async () => {
      const [usage, summary, users, deletedUsers, conversations] = await Promise.all([
        http.get<unknown>('/app/v1/usage/', {
          params: {
            ...dateParams,
            skip: 0,
            limit: 500,
            ...(model ? { model } : {}),
          },
        }),
        http.get<unknown>('/app/v1/usage/summary', { params: dateParams }),
        http.get<unknown>('/app/v1/users/', { params: { skip: 0, limit: 500 } }),
        http.get<unknown>('/app/v1/users/deleted/list', { params: { skip: 0, limit: 500 } }),
        http.get<unknown>('/app/v1/conversations/', { params: { all_users: true, skip: 0, limit: 1 } }),
      ]);
      return dashboardSchema.parse({ usage, summary, users, deletedUsers, conversations });
    },
  });
}
