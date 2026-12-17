import { useState } from "react";

/**
 * A text draft that follows the saved value: when the saved value changes (a save came back, or
 * another edit), the draft shows it; while the saved value is unchanged (a refused save) the draft
 * is left alone, so what was typed is not lost and the input is never remounted.
 */
export function useSyncedDraft(saved: string) {
  const [draft, setDraft] = useState(saved);
  const [seen, setSeen] = useState(saved);
  if (seen !== saved) {
    setSeen(saved);
    setDraft(saved);
  }
  return [draft, setDraft] as const;
}
