import { ChevronDownIcon } from "@animateicons/react/lucide/chevron-down-icon";
import { FileIcon } from "@animateicons/react/lucide/file-icon";
import { PaperclipIcon } from "@animateicons/react/lucide/paperclip-icon";
import { Trash2Icon } from "@animateicons/react/lucide/trash-2-icon";
import { useQuery } from "@tanstack/react-query";
import { type ChangeEvent, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { ApiError } from "@/api/client";
import {
  type AttachmentDto,
  attachmentsQuery,
  attachmentUrl,
  useAttachmentMutations,
} from "@/api/queries/attachments";
import { RelativeTime } from "@/components/relative-time";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useIconHover } from "@/lib/use-icon-hover";
import { useMemberName } from "../tasks/use-member-name";
import { AttachmentsSource, useAttachments } from "./attachments-context";
import { uploadErrorMessage } from "./upload-error-message";
import { useFormatSize } from "./use-format-size";

function Row({
  attachment,
  uploader,
  onDelete,
}: {
  attachment: AttachmentDto;
  uploader: string;
  onDelete: (a: AttachmentDto) => void;
}) {
  const { t } = useTranslation();
  const { openImage } = useAttachments();
  const formatSize = useFormatSize();
  const deleteIcon = useIconHover();
  const isImage = attachment.kind === "image";
  const nameId = useId();
  const content = (
    <>
      {isImage ? (
        <img
          src={attachmentUrl(attachment.id)}
          alt=""
          loading="lazy"
          className="size-8 shrink-0 rounded-sm object-cover"
        />
      ) : (
        <span className="flex size-8 shrink-0 items-center justify-center">
          <FileIcon size={16} className="text-muted-foreground" aria-hidden />
        </span>
      )}
      <span className="flex min-w-0 flex-1 flex-col">
        <span
          id={nameId}
          className="truncate text-sm group-hover:underline"
          title={attachment.filename}
        >
          {attachment.filename}
        </span>
        <span className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
          <span>{formatSize(attachment.size)}</span>
          <span aria-hidden>·</span>
          <span>{t(`attachments.source.${attachment.source}`)}</span>
          <span aria-hidden>·</span>
          <span>{uploader}</span>
          <span aria-hidden>·</span>
          <RelativeTime iso={attachment.createdAt} />
        </span>
      </span>
    </>
  );
  // The accessible name stays the file name: the meta line is part of the target but not of its name.
  const targetClass = "group flex min-w-0 flex-1 items-center gap-2 text-left";
  return (
    <li className="flex items-center gap-3 py-1">
      {isImage ? (
        <button
          type="button"
          aria-labelledby={nameId}
          className={targetClass}
          onClick={() => openImage(attachment.id)}
        >
          {content}
        </button>
      ) : (
        <a
          aria-labelledby={nameId}
          className={targetClass}
          href={attachmentUrl(attachment.id)}
          target="_blank"
          rel="noopener noreferrer"
        >
          {content}
        </a>
      )}
      {attachment.canDelete && (
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={t("attachments.delete", { name: attachment.filename })}
          onClick={() => onDelete(attachment)}
          {...deleteIcon.triggerProps}
        >
          <Trash2Icon ref={deleteIcon.ref} size={14} />
        </Button>
      )}
    </li>
  );
}

/** The task's files under its description: collapsed by default, one row per file, oldest first. */
export function AttachmentsSection({
  taskId,
  workspaceId,
}: {
  taskId: string;
  workspaceId: string;
}) {
  return (
    <AttachmentsSource value="description">
      <Section taskId={taskId} workspaceId={workspaceId} />
    </AttachmentsSource>
  );
}

function Section({ taskId, workspaceId }: { taskId: string; workspaceId: string }) {
  const { t } = useTranslation();
  const list = useQuery(attachmentsQuery(taskId));
  const memberName = useMemberName(workspaceId);
  const { remove, refresh } = useAttachmentMutations(taskId);
  const { upload } = useAttachments();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState<string[]>([]);
  // The target outlives the dialog's closing animation: the title keeps naming the file.
  const [target, setTarget] = useState<AttachmentDto | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const chevron = useIconHover();
  const files = list.data;

  if (!files || (files.length === 0 && !upload)) return null;

  function pick(e: ChangeEvent<HTMLInputElement>) {
    const chosen = Array.from(e.target.files ?? []);
    e.target.value = "";
    for (const file of chosen) {
      setPending((names) => [...names, file.name]);
      upload?.("description", file)
        .catch((error) => toast.error(uploadErrorMessage(error, t), { description: file.name }))
        .finally(() =>
          setPending((names) => {
            const at = names.indexOf(file.name);
            return names.filter((_, i) => i !== at);
          }),
        );
    }
  }

  async function confirmDelete() {
    if (!target) return;
    setDeleting(true);
    try {
      await remove(target.id);
    } catch (error) {
      // A 404 means the file is already gone: the refreshed list says so, no need to alarm.
      if (!(error instanceof ApiError && error.status === 404))
        toast.error(t("attachments.deleteError"), { description: target.filename });
      await refresh();
    } finally {
      setDeleting(false);
      setConfirming(false);
    }
  }

  return (
    <section className="px-2">
      <button
        type="button"
        aria-expanded={open}
        className="flex items-center gap-1.5 text-sm font-medium"
        onClick={() => setOpen((v) => !v)}
        {...chevron.triggerProps}
      >
        <ChevronDownIcon
          ref={chevron.ref}
          size={14}
          className={open ? "" : "-rotate-90"}
          aria-hidden
        />
        {t("attachments.title", { count: files.length })}
      </button>
      {open && (
        <div className="mt-1 flex flex-col gap-1">
          {files.length > 0 && (
            <ul className="flex flex-col">
              {files.map((attachment) => (
                <Row
                  key={attachment.id}
                  attachment={attachment}
                  uploader={memberName(
                    attachment.uploaderId,
                    false,
                    attachment.uploaderIsSuperAdmin,
                  )}
                  onDelete={(attachment) => {
                    setTarget(attachment);
                    setConfirming(true);
                  }}
                />
              ))}
            </ul>
          )}
          {pending.map((name, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: two uploads may share a name
            <p key={`${name}-${i}`} role="status" className="text-xs text-muted-foreground">
              {t("attachments.uploading", { name })}
            </p>
          ))}
          {upload && (
            <div>
              <input
                ref={input}
                type="file"
                multiple
                hidden
                aria-label={t("attachments.attach")}
                onChange={pick}
              />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => input.current?.click()}
              >
                <PaperclipIcon size={14} aria-hidden />
                {t("attachments.attach")}
              </Button>
            </div>
          )}
        </div>
      )}
      <Dialog open={confirming} onOpenChange={(o) => !o && !deleting && setConfirming(false)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("attachments.deleteTitle", { name: target?.filename })}</DialogTitle>
            <DialogDescription>{t("attachments.deleteDescription")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" disabled={deleting} onClick={() => setConfirming(false)}>
              {t("attachments.deleteCancel")}
            </Button>
            <Button variant="destructive" disabled={deleting} onClick={confirmDelete}>
              {t("attachments.deleteConfirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
