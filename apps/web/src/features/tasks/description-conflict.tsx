import { Suspense } from "react";
import { useTranslation } from "react-i18next";
import { LazyRichText } from "@/components/rich-text/lazy";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

/** The description was changed by someone else while the user's own text is not saved: the user picks one. */
export function DescriptionConflict({
  recent,
  unsaved,
  busy,
  onKeepMine,
  onTakeRecent,
}: {
  /** The description as it is now, in Markdown. */
  recent: string;
  /** Only a text restored from a closed panel: no recent version to show, the second action drops it. */
  unsaved: boolean;
  /** A file is still uploading into the user's text, or a save is in flight: neither action may run yet. */
  busy: boolean;
  onKeepMine: () => void;
  onTakeRecent: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-2 rounded-md border border-border bg-muted/40 p-3">
      <div role="alert" className="flex flex-col gap-0.5 text-sm">
        <p className="font-medium">{t(unsaved ? "task.unsavedTitle" : "task.conflictTitle")}</p>
        <p className="text-muted-foreground">
          {t(unsaved ? "task.unsavedBody" : "task.conflictBody")}
        </p>
      </div>
      {!unsaved && (
        <section
          aria-label={t("task.conflictRecent")}
          // Focusable so a keyboard user can scroll a long text.
          // biome-ignore lint/a11y/noNoninteractiveTabindex: scrollable region
          tabIndex={0}
          className="max-h-60 overflow-y-auto rounded-md border bg-background px-2"
        >
          {recent === "" ? (
            <p className="py-1.5 text-sm text-muted-foreground">{t("task.conflictEmpty")}</p>
          ) : (
            <Suspense fallback={<Skeleton className="h-16 w-full" />}>
              <LazyRichText markdown={recent} />
            </Suspense>
          )}
        </section>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={onTakeRecent}>
          {t(unsaved ? "task.unsavedDrop" : "task.conflictTakeRecent")}
        </Button>
        <Button type="button" size="sm" disabled={busy} onClick={onKeepMine}>
          {t("task.conflictKeepMine")}
        </Button>
      </div>
    </div>
  );
}
