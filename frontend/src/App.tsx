import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from 'react-router-dom';
import { ApiError } from '@/api/client';
import { Toaster } from '@/components/ui/Toaster';
import { router } from './router';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Kein Nachladen-Schwall beim Tabwechsel (T-807a); taktgebundene Daten haben eigene, längere Frische
      staleTime: 30_000,
      refetchOnWindowFocus: true,
      retry: (count, err) => !(err instanceof ApiError && err.status >= 400 && err.status < 500) && count < 2,
    },
  },
});

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
      <Toaster />
    </QueryClientProvider>
  );
}
