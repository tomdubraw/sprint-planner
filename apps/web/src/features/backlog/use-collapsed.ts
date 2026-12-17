import { useState } from "react";

function read(key: string): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

/** Collapsed section ids, remembered per project in `localStorage` (`sp.collapsed.<projectId>`). */
export function useCollapsed(projectId: string) {
  const key = `sp.collapsed.${projectId}`;
  const [ids, setIds] = useState(() => read(key));
  return {
    isCollapsed: (id: string) => ids.includes(id),
    toggle: (id: string) => {
      const next = ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];
      localStorage.setItem(key, JSON.stringify(next));
      setIds(next);
    },
  };
}
