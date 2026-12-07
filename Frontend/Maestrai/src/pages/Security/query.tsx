import { useMutation } from '@tanstack/react-query';

export function useSecurityActionMutation() {
  return useMutation({
    mutationFn: async (_action: string) => {
      await new Promise((resolve) => setTimeout(resolve, 200));
      return { ok: true };
    },
  });
}
