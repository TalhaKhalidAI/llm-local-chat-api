import { useMutation } from '@tanstack/react-query';

export function useModelLifecycleMutation() {
  return useMutation({
    mutationFn: async (_action: string) => {
      await new Promise((resolve) => setTimeout(resolve, 250));
      return { ok: true };
    },
  });
}
