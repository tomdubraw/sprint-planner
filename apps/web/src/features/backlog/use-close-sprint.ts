import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { ApiError, api } from "@/api/client";
import type { CloseDestination } from "./close-sprint-dialog";

/** Completes a sprint: success toast and refreshed project data, or an error toast (dialog stays open). */
export function useCloseSprint(projectId: string, onClosed: () => void) {
  const { t } = useTranslation();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({
      sprintId,
      destination,
    }: {
      sprintId: string;
      name: string;
      destination: CloseDestination;
    }) => {
      const { response } = await api.POST("/api/sprints/{sprintId}/close", {
        params: { path: { sprintId } },
        body: { destination },
      });
      if (!response.ok) throw new ApiError(response.status);
    },
    onSuccess: async (_data, { name }) => {
      toast.success(t("backlog.sprintClosed", { name }));
      onClosed();
      await client.invalidateQueries({ queryKey: ["projects", projectId] });
    },
    onError: () => toast.error(t("backlog.actionError")),
  });
}
