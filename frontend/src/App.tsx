import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from 'react-router-dom';
import { ApiError } from '@/api/client';
import { errorMessage, retryAfterOf } from '@/lib/errors';
import { toast } from '@/stores/toast';
import { useCheckpointStore } from '@/stores/checkpoint';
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

/** Türsteher (T-806): Ein blockierter Spielzug öffnet den Dialog; der Spielzug selbst blieb ohne Wirkung. */
function onMutationError(err: unknown) {
  if (!(err instanceof ApiError) || err.status !== 428 || err.code !== 'CHECKPOINT_REQUIRED') return;
  const id = err.details?.checkpointId;
  if (typeof id === 'string') useCheckpointStore.getState().request(id);
  void queryClient.invalidateQueries({ queryKey: ['me'], exact: true });
}

const queryClient: QueryClient = new QueryClient({
  queryCache: new QueryCache({ onError: onQueryError }),
  mutationCache: new MutationCache({ onError: onMutationError }),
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
