import { BookmarkIcon } from "@animateicons/react/lucide/bookmark-icon";
import { Trash2Icon } from "@animateicons/react/lucide/trash-2-icon";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { ApiError, api } from "@/api/client";
import { filtersQuery, type SavedFilter } from "@/api/queries/filters";
import { ErrorText, Field } from "@/components/field";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useIconHover } from "@/lib/use-icon-hover";
import { useTaskFilter } from "./filter-context";

const MAX_NAME = 50;

function SavedRow({
  saved,
  pending,
  onApply,
  onDelete,
}: {
  saved: SavedFilter;
  pending: boolean;
  onApply: () => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation();
  const trash = useIconHover();
  return (
    <li className="flex items-center gap-1">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        title={saved.name}
        className="min-w-0 flex-1 justify-start font-normal"
        onClick={onApply}
      >
        <span className="truncate">{saved.name}</span>
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label={t("filters.delete", { name: saved.name })}
        disabled={pending}
        onClick={onDelete}
        {...trash.triggerProps}
      >
        <Trash2Icon ref={trash.ref} size={14} />
      </Button>
    </li>
  );
}

/** The caller's own filters of the project: apply, delete, or save the current one under a name. */
export function SavedFilters({ projectId }: { projectId: string }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const [filter, setFilter] = useTaskFilter();
  const icon = useIconHover();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const list = useQuery({ ...filtersQuery(projectId), enabled: open });
  const refresh = () => client.invalidateQueries({ queryKey: filtersQuery(projectId).queryKey });

  const trimmed = name.trim();
  const replaced = list.data?.find((f) => f.name.toLowerCase() === trimmed.toLowerCase());
  const save = useMutation({
    mutationFn: async (body: Pick<SavedFilter, "name" | "filter">) => {
      const { response } = await api.PUT("/api/projects/{projectId}/filters", {
        params: { path: { projectId } },
        body,
      });
      if (!response.ok) throw new ApiError(response.status);
    },
    onSuccess: async (_data, body) => {
      toast.success(t("filters.savedToast", { name: body.name }));
      setName("");
      await refresh();
    },
  });
  const remove = useMutation({
    mutationFn: async (filterId: string) => {
      const { response } = await api.DELETE("/api/projects/{projectId}/filters/{filterId}", {
        params: { path: { projectId, filterId } },
      });
      // Already deleted elsewhere: the list only needs reading again.
      if (!response.ok && response.status !== 404) throw new ApiError(response.status);
    },
    onSuccess: refresh,
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    if (trimmed !== "" && !save.isPending) save.mutate({ name: trimmed, filter });
  }
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          save.reset();
          remove.reset();
        }
      }}
    >
      <PopoverTrigger asChild>
        <Button type="button" variant="ghost" size="sm" {...icon.triggerProps}>
          <BookmarkIcon ref={icon.ref} size={14} />
          {t("filters.saved")}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        aria-label={t("filters.saved")}
        className="flex max-h-(--radix-popover-content-available-height) flex-col gap-3 overflow-y-auto p-3"
      >
        {list.isPending && <p className="text-sm text-muted-foreground">{t("common.loading")}</p>}
        {list.isLoadingError && <ErrorText>{t("common.error")}</ErrorText>}
        {list.data?.length === 0 && (
          <p className="text-sm text-muted-foreground">{t("filters.savedEmpty")}</p>
        )}
        {list.data && list.data.length > 0 && (
          <ul className="flex max-h-60 flex-col overflow-y-auto">
            {list.data.map((saved) => (
              <SavedRow
                key={saved.id}
                saved={saved}
                pending={remove.isPending}
                onApply={() => {
                  setFilter(saved.filter);
                  setOpen(false);
                }}
                onDelete={() => remove.mutate(saved.id)}
              />
            ))}
          </ul>
        )}
        {remove.isError && <ErrorText>{t("filters.deleteError")}</ErrorText>}
        {/* Without the list, a replacement could not be announced. */}
        {list.data &&
          (filter.text.trim() === "" && filter.conditions.length === 0 ? (
            <p className="text-xs text-muted-foreground">{t("filters.nothingToSave")}</p>
          ) : (
            <form onSubmit={submit} className="flex flex-col gap-2 border-t pt-3">
              <Field
                label={t("filters.name")}
                value={name}
                maxLength={MAX_NAME}
                autoComplete="off"
                onChange={(event) => setName(event.target.value)}
              />
              <p aria-live="polite" className="text-xs text-muted-foreground empty:hidden">
                {replaced && t("filters.replaces", { name: replaced.name })}
              </p>
              {save.isError && (
                <ErrorText>
                  {save.error instanceof ApiError && save.error.status === 409
                    ? t("filters.tooMany")
                    : t("filters.saveError")}
                </ErrorText>
              )}
              <Button type="submit" size="sm" disabled={trimmed === "" || save.isPending}>
                {t(replaced ? "filters.replace" : "filters.save")}
              </Button>
            </form>
          ))}
      </PopoverContent>
    </Popover>
  );
}
