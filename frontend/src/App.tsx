import { QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from 'react-router-dom';
import { ApiError } from '@/api/client';
import { errorMessage, retryAfterOf } from '@/lib/errors';
import { toast } from '@/stores/toast';
import { Toaster } from '@/components/ui/Toaster';
import { router } from './router';

/** Hinweis bei 429 aus Abfragen (T-804), höchstens einmal je Wartezeit. Aktionen melden ihre Fehler selbst. */
let rateHintUntil = 0;
function onQueryError(err: unknown) {
  const wait = retryAfterOf(err);
  if (wait === null || Date.now() < rateHintUntil) return;
  rateHintUntil = Date.now() + wait * 1000;
  toast.warn(errorMessage(err));
}

const queryClient = new QueryClient({
  queryCache: new QueryCache({ onError: onQueryError }),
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
