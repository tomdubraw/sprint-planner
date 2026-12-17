import { useNavigate, useSearch } from "@tanstack/react-router";

/** A boolean URL flag (`?name=true`), e.g. to keep a dialog open state linkable. */
export function useSearchFlag(name: string): [boolean, (value: boolean) => void] {
  const search = useSearch({ strict: false }) as Record<string, unknown>;
  const navigate = useNavigate();
  return [
    search[name] === true,
    (value) => {
      void navigate({
        to: ".",
        replace: true,
        search: (prev: object) => ({ ...prev, [name]: value ? true : undefined }),
      });
    },
  ];
}
