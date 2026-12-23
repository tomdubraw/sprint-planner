import { FileIcon } from "@animateicons/react/lucide/file-icon";
import type { MarkViewProps } from "@tiptap/core";
import { MarkViewContent, NodeViewWrapper, type ReactNodeViewProps } from "@tiptap/react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { attachmentUrl } from "@/api/queries/attachments";
import { useAttachments } from "@/features/attachments/attachments-context";
import { useFormatSize } from "@/features/attachments/use-format-size";
import { attachmentIdFromHref, isAttachmentId } from "./markdown";

/** Shown in place of a file that is no longer attached to the task. */
function DeletedNotice() {
  const { t } = useTranslation();
  return (
    <span className="inline-flex items-center gap-1 rounded-md border border-dashed border-border px-2 py-0.5 text-muted-foreground text-sm">
      <FileIcon size={14} aria-hidden />
      {t("attachments.deleted")}
    </span>
  );
}

/** An attachment picture in the text: capped to the text width, a click opens it full screen. */
export function AttachmentImageView({ node }: ReactNodeViewProps) {
  const { byId, openImage } = useAttachments();
  const [failed, setFailed] = useState(false);
  const id = String(node.attrs.id);
  const src = isAttachmentId(node.attrs.id) ? attachmentUrl(node.attrs.id) : null;
  const missing = src === null || failed || (byId !== undefined && !byId.has(id));
  return (
    <NodeViewWrapper as="span" contentEditable={false}>
      {missing ? (
        <DeletedNotice />
      ) : (
        <button
          type="button"
          className="inline-block max-w-full cursor-zoom-in align-bottom"
          onClick={() => openImage(id)}
        >
          <img
            src={src ?? undefined}
            alt={String(node.attrs.alt ?? "")}
            className="max-h-96 max-w-full rounded-md"
            onError={() => setFailed(true)}
          />
        </button>
      )}
    </NodeViewWrapper>
  );
}

/** A link to an attachment: file icon, the text, the size; a notice when the file is gone. */
export function AttachmentLinkView({ mark }: MarkViewProps) {
  const { byId } = useAttachments();
  const formatSize = useFormatSize();
  const href = String(mark.attrs.href ?? "");
  const id = attachmentIdFromHref(href);
  const file = id === null ? undefined : byId?.get(id);
  if (id !== null && byId !== undefined && file === undefined) {
    return (
      <>
        <DeletedNotice />
        <span hidden>
          <MarkViewContent />
        </span>
      </>
    );
  }
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      {...(mark.attrs.title ? { title: String(mark.attrs.title) } : {})}
    >
      <FileIcon size={14} aria-hidden className="mr-1 inline-block align-text-bottom" />
      <MarkViewContent />
      {file && (
        <span contentEditable={false} className="ml-1 text-muted-foreground no-underline">
          ({formatSize(file.size)})
        </span>
      )}
    </a>
  );
}
