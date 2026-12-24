import { create } from 'zustand';

/**
 * Türsteher-Kontrolle (T-806): welche Kontrolle der Dialog zeigen soll.
 * - `requestedId`: ein Spielzug kam mit 428 CHECKPOINT_REQUIRED zurück → Dialog sofort öffnen.
 * - `dismissedId`: vom Spieler auf „Später“ gesetzt → nicht von allein wieder öffnen,
 *   erst beim nächsten blockierten Spielzug.
 */
interface CheckpointState {
  requestedId: string | null;
  dismissedId: string | null;
  request: (id: string) => void;
  dismiss: (id: string) => void;
  clear: () => void;
}

export const useCheckpointStore = create<CheckpointState>((set) => ({
  requestedId: null,
  dismissedId: null,
  request: (id) => set({ requestedId: id, dismissedId: null }),
  dismiss: (id) => set({ requestedId: null, dismissedId: id }),
  clear: () => set({ requestedId: null, dismissedId: null }),
}));
