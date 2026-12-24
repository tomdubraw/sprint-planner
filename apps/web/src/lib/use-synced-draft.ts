import { useState } from "react";

/**
 * A text draft that follows the saved value while it is untouched: when the saved value changes the
 * draft shows it only if the draft still equals the value it last showed. Typed text survives a remote
 * change and is saved on blur (last save wins). After a save, set the draft to the exact text that was
 * sent: it then equals the saved value and follows again.
 */
export function useSyncedDraft(saved: string) {
  const [draft, setDraft] = useState(saved);
  const [seen, setSeen] = useState(saved);
  if (seen !== saved) {
    setSeen(saved);
    if (draft === seen) setDraft(saved);
  }
  return [draft, setDraft] as const;
}
