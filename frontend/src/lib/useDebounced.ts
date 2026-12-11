import { useEffect, useState } from 'react';

/** Liefert `value` erst, wenn er sich `ms` lang nicht geändert hat (z. B. Menge → Preisvorschau). */
export function useDebounced<T>(value: T, ms = 300): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = window.setTimeout(() => setV(value), ms);
    return () => window.clearTimeout(id);
  }, [value, ms]);
  return v;
}
