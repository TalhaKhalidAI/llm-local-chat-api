// src/api/http/query.ts
import { QueryClient } from '@tanstack/react-query';
import { ToastMsgs } from '../toastUtils';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: false,
      refetchOnMount: false,
      staleTime: 15 * 60 * 1000,
      refetchOnReconnect: false,
      refetchOnWindowFocus: false,
      
      throwOnError: false,
    },
    mutations: {
      // ✅ ADD THIS: Handle mutation errors
      onError: (error: unknown) => {
        const status = error && typeof error === 'object' && 'status' in error
          ? error.status
          : undefined;
        const message = error && typeof error === 'object' && 'message' in error
          ? String(error.message)
          : 'Operation failed';
        if (typeof status !== 'number') ToastMsgs.error(message);
      },
    },
 
  },
});