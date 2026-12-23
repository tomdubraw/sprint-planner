import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { ApiError, api, errorDetail } from "../client";
import type { paths } from "../schema";
import { activityQuery } from "./activity";

export type AttachmentDto =
  paths["/api/tasks/{taskId}/attachments"]["get"]["responses"]["200"]["content"]["application/json"][number];
export type AttachmentSource = AttachmentDto["source"];

export const attachmentsQuery = (taskId: string) =>
  queryOptions({
    queryKey: ["tasks", taskId, "attachments"],
    queryFn: async () => {
      const { data, response } = await api.GET("/api/tasks/{taskId}/attachments", {
        params: { path: { taskId } },
      });
      if (!data) throw new ApiError(response.status);
      return data;
    },
  });

/** The path a Markdown reference to an attachment holds. */
export const attachmentUrl = (id: string) => `/api/attachments/${id}`;

/** Uploads in flight across the whole application; the rest wait their turn. */
const MAX_CONCURRENT_UPLOADS = 3;
let running = 0;
const queue: (() => void)[] = [];

function acquire(): Promise<void> {
  if (running < MAX_CONCURRENT_UPLOADS) {
    running += 1;
    return Promise.resolve();
  }
  return new Promise((resolve) => queue.push(resolve));
}

function release() {
  // A waiting upload takes over the freed slot.
  const next = queue.shift();
  if (next) next();
  else running -= 1;
}

async function send(taskId: string, source: AttachmentSource, file: File): Promise<AttachmentDto> {
  const body = new FormData();
  // The API reads `source` before the file: the field order is part of the contract.
  body.append("source", source);
  body.append("file", file);
  const response = await globalThis.fetch(
    `${window.location.origin}/api/tasks/${taskId}/attachments`,
    { method: "POST", body, credentials: "include" },
  );
  if (!response.ok) {
    const detail = errorDetail(await response.json().catch(() => undefined));
    throw new ApiError(response.status, detail);
  }
  return (await response.json()) as AttachmentDto;
}

/** Uploads one file; at most 3 uploads run at once in the whole application. */
export async function uploadAttachment(
  taskId: string,
  source: AttachmentSource,
  file: File,
): Promise<AttachmentDto> {
  await acquire();
  try {
    return await send(taskId, source, file);
  } finally {
    release();
  }
}

/** Both writes change the list and what the history shows. */
export function useAttachmentMutations(taskId: string) {
  const client = useQueryClient();
  const refresh = () =>
    Promise.all([
      client.invalidateQueries({ queryKey: attachmentsQuery(taskId).queryKey }),
      client.invalidateQueries({ queryKey: activityQuery(taskId).queryKey }),
    ]);
  const upload = useMutation({
    mutationFn: ({ source, file }: { source: AttachmentSource; file: File }) =>
      uploadAttachment(taskId, source, file),
    onSuccess: refresh,
  });
  const remove = useMutation({
    mutationFn: async (id: string) => {
      const { response, error } = await api.DELETE("/api/attachments/{attachmentId}", {
        params: { path: { attachmentId: id } },
      });
      if (!response.ok) throw new ApiError(response.status, errorDetail(error));
    },
    onSuccess: refresh,
  });
  const { mutateAsync: uploadAsync } = upload;
  const { mutateAsync: removeAsync } = remove;
  return {
    upload: useCallback(
      (source: AttachmentSource, file: File) => uploadAsync({ source, file }),
      [uploadAsync],
    ),
    remove: useCallback((id: string) => removeAsync(id), [removeAsync]),
    refresh,
  };
}
