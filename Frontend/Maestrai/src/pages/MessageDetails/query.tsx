import { useQuery } from '@tanstack/react-query';
import { http } from '../../api/http/https';
import { messageDetailsSchema } from './schema';

export function useMessageDetailsQuery(messageId?: string) {
  return useQuery({
    queryKey: ['message-details', messageId],
    enabled: Boolean(messageId),
    queryFn: async () => messageDetailsSchema.parse(
      await http.get<unknown>(`/app/v1/messages/${messageId}`),
    ),
  });
}
