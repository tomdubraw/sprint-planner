import { useTranslation } from "react-i18next";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { cn } from "@/lib/utils";

const SIZES = { sm: "size-6 text-[10px]", md: "size-8 text-xs" } as const;

// One stable colour per person, legible on both themes.
const COLORS = [
  "bg-sky-500/20 text-sky-700 dark:text-sky-300",
  "bg-violet-500/20 text-violet-700 dark:text-violet-300",
  "bg-emerald-500/20 text-emerald-700 dark:text-emerald-300",
  "bg-amber-500/20 text-amber-700 dark:text-amber-300",
  "bg-rose-500/20 text-rose-700 dark:text-rose-300",
  "bg-teal-500/20 text-teal-700 dark:text-teal-300",
  "bg-indigo-500/20 text-indigo-700 dark:text-indigo-300",
  "bg-orange-500/20 text-orange-700 dark:text-orange-300",
] as const;

function colorFor(name: string): string {
  let hash = 0;
  for (const char of name) hash = (hash * 31 + (char.codePointAt(0) ?? 0)) >>> 0;
  return COLORS[hash % COLORS.length] ?? COLORS[0];
}

export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const first = words[0] ?? "";
  const letters =
    words.length > 1
      ? [first, words[words.length - 1] ?? ""].map((w) => Array.from(w)[0])
      : Array.from(first).slice(0, 2);
  return letters.join("").toUpperCase();
}

export function UserAvatar({
  name,
  size = "sm",
  className,
}: {
  name?: string | null;
  size?: "sm" | "md";
  className?: string;
}) {
  const { t } = useTranslation();
  if (!name?.trim()) {
    return (
      <span
        role="img"
        aria-label={t("task.unassigned")}
        className={cn(
          "inline-flex shrink-0 rounded-full border border-dashed border-muted-foreground/60",
          SIZES[size],
          className,
        )}
      />
    );
  }
  return (
    <Avatar title={name} className={cn(SIZES[size], className)}>
      <AvatarFallback className={cn("font-semibold", colorFor(name))}>
        {initials(name)}
      </AvatarFallback>
    </Avatar>
  );
}
