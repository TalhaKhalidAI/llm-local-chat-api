import { useQuery } from '@tanstack/react-query';
import { http } from '../../api/http/https';
import { adminUserSchema } from '../AdminUsers/schema';

export function useAssignedAccountsQuery(accountIds: number[]) {
  return useQuery({
    queryKey: ['assigned-accounts', accountIds],
    enabled: accountIds.length > 0,
    queryFn: async () => Promise.all(accountIds.map(async (id) => {
      const user = adminUserSchema.parse(await http.get<unknown>(`/app/v1/users/${id}`));
      return {
        id: String(user.id),
        userId: user.id,
        username: user.username,
        email: user.email,
        status: user.disabled || !user.is_active ? 'DISABLED' : 'ACTIVE',
        assignedBadge: `Assigned account #${user.id}`,
      };
    })),
  });
}
