import { useQuery } from "@tanstack/react-query";
import { createContext, type ReactNode, useContext, useMemo, useState } from "react";
import {
  type AttachmentDto,
  type AttachmentSource,
  attachmentsQuery,
  useAttachmentMutations,
} from "@/api/queries/attachments";
import { useCan } from "../permissions/use-can";
import { ImageLightbox } from "./image-lightbox";

type Upload = (source: AttachmentSource, file: File) => Promise<AttachmentDto>;

export type AttachmentsValue = {
  /** The task's files by id; `undefined` until the list has loaded. */
  byId: Map<string, AttachmentDto> | undefined;
  /** Absent when the caller may not attach from this place. */
  upload?: Upload;
  /** Where the editors under this context attach from. */
  uploadSource?: AttachmentSource;
  openImage(id: string): void;
};

/** Uploads by origin, private to the provider: `AttachmentsSource` picks one for its subtree. */
type Uploads = Record<AttachmentSource, Upload | undefined>;

const noop = () => {};
/**
 * Exactly what `useAttachments()` returns: a test of a rich-text component supplies its own value
 * with `<AttachmentsContext.Provider value={…}>`.
 */
export const AttachmentsContext = createContext<AttachmentsValue>({
  byId: undefined,
  openImage: noop,
});
const UploadsContext = createContext<Uploads | null>(null);

/**
 * Loads the task's attachments and the lightbox once for the panel. A file is attached from the
 * description or the list with `task.update` (scope judged on the task's author), from a comment
 * with `comment.create`.
 */
export function AttachmentsProvider({
  taskId,
  workspaceId,
  authorId,
  children,
}: {
  taskId: string;
  workspaceId: string;
  authorId: string;
  children: ReactNode;
}) {
  const can = useCan(workspaceId);
  const list = useQuery(attachmentsQuery(taskId));
  const { upload } = useAttachmentMutations(taskId);
  const [openId, setOpenId] = useState<string | null>(null);
  const canUpdate = can("task.update", { authorId });
  const canComment = can("comment.create");
  const byId = useMemo(
    () => (list.data ? new Map(list.data.map((a) => [a.id, a])) : undefined),
    [list.data],
  );
  const uploads = useMemo<Uploads>(
    () => ({
      description: canUpdate ? upload : undefined,
      comment: canComment ? upload : undefined,
    }),
    [canUpdate, canComment, upload],
  );
  const value = useMemo<AttachmentsValue>(
    () => ({
      byId,
      openImage: setOpenId,
      upload: uploads.description,
      uploadSource: "description",
    }),
    [byId, uploads],
  );
  const open = openId === null ? undefined : byId?.get(openId);
  return (
    <UploadsContext.Provider value={uploads}>
      <AttachmentsContext.Provider value={value}>
        {children}
        <ImageLightbox attachment={open} onClose={() => setOpenId(null)} />
      </AttachmentsContext.Provider>
    </UploadsContext.Provider>
  );
}

/** Tells the editors below where their uploads come from, and so whether they may attach. */
export function AttachmentsSource({
  value,
  children,
}: {
  value: AttachmentSource;
  children: ReactNode;
}) {
  const parent = useContext(AttachmentsContext);
  const uploads = useContext(UploadsContext);
  const scoped = useMemo<AttachmentsValue>(
    () => ({
      ...parent,
      uploadSource: value,
      // Without a provider (a test supplying the value directly) the given `upload` stands.
      upload: uploads ? uploads[value] : parent.upload,
    }),
    [parent, uploads, value],
  );
  return <AttachmentsContext.Provider value={scoped}>{children}</AttachmentsContext.Provider>;
}

export function useAttachments(): AttachmentsValue {
  return useContext(AttachmentsContext);
}
