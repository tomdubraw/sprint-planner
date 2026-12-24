import { PencilIcon } from "@animateicons/react/lucide/pencil-icon";
import { Trash2Icon } from "@animateicons/react/lucide/trash-2-icon";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Suspense, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiError, api } from "@/api/client";
import { activityQuery } from "@/api/queries/activity";
import { commentsQuery, type TaskComment } from "@/api/queries/comments";
import { ErrorText } from "@/components/field";
import { RelativeTime } from "@/components/relative-time";
import { LazyRichText, LazyRichTextEditor } from "@/components/rich-text/lazy";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { UserAvatar } from "@/components/user-avatar";
import { formatExact } from "@/lib/relative-time";
import { useIconHover } from "@/lib/use-icon-hover";
import { AttachmentsSource } from "../attachments/attachments-context";
import { useCan } from "../permissions/use-can";
import { FIELD_ATTR } from "./field-attr";
import { useMemberName } from "./use-member-name";

const editorFallback = <Skeleton className="h-24 w-full" />;

/** Comment writes also change what the history shows, so both lists are refetched after each. */
function useCommentMutations(taskId: string) {
  const client = useQueryClient();
  const refresh = () =>
    Promise.all([
      client.invalidateQueries({ queryKey: commentsQuery(taskId).queryKey }),
      client.invalidateQueries({ queryKey: activityQuery(taskId).queryKey }),
    ]);
  const base = `/api/tasks/{taskId}/comments` as const;
  const create = useMutation({
    mutationFn: async (body: string) => {
      const { response } = await api.POST(base, { params: { path: { taskId } }, body: { body } });
      if (!response.ok) throw new ApiError(response.status);
    },
    onSettled: refresh,
  });
  const update = useMutation({
    mutationFn: async ({ id, body }: { id: string; body: string }) => {
      const { response } = await api.PATCH(`${base}/{commentId}`, {
        params: { path: { taskId, commentId: id } },
        body: { body },
      });
      if (!response.ok) throw new ApiError(response.status);
    },
    onSettled: refresh,
  });
  const remove = useMutation({
    mutationFn: async (id: string) => {
      const { response } = await api.DELETE(`${base}/{commentId}`, {
        params: { path: { taskId, commentId: id } },
      });
      if (!response.ok) throw new ApiError(response.status);
    },
    onSettled: refresh,
  });
  return { create, update, remove };
}

type Mutations = ReturnType<typeof useCommentMutations>;

function AddComment({ create }: { create: Mutations["create"] }) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState("");
  // Bumped to remount the (uncontrolled) editor empty after a comment is sent.
  const [epoch, setEpoch] = useState(0);
  const [error, setError] = useState(false);
  // A file pasted or dropped in the box is still on its way: a comment sent now would leave it out.
  const [uploading, setUploading] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  // The new, empty editor mounted after a send takes the focus.
  const [focusNew, setFocusNew] = useState(false);
  // After a failure, the kept editor takes the focus back once it is no longer inert.
  const [refocus, setRefocus] = useState(false);

  // The browser drops the focus of an inert element: give it back, unless the user put it elsewhere.
  const focusStayedHere = () => {
    const active = document.activeElement;
    return active === null || active === document.body || box.current?.contains(active) === true;
  };

  useEffect(() => {
    if (!refocus || create.isPending) return;
    setRefocus(false);
    box.current?.querySelector<HTMLElement>("[contenteditable='true']")?.focus();
  }, [refocus, create.isPending]);

  function submit(markdown: string) {
    if (markdown.trim() === "" || create.isPending || uploading) return;
    setError(false);
    create.mutate(markdown, {
      onSuccess: () => {
        setDraft("");
        setFocusNew(focusStayedHere());
        setEpoch((n) => n + 1);
      },
      onError: () => {
        setError(true);
        setRefocus(focusStayedHere());
      },
    });
  }
  return (
    <div ref={box} className="flex flex-col gap-2" {...{ [FIELD_ATTR]: "" }}>
      {/* Inert while sending: text typed now would be wiped when the box is emptied. */}
      <div inert={create.isPending}>
        <Suspense fallback={editorFallback}>
          <AttachmentsSource value="comment">
            <LazyRichTextEditor
              key={epoch}
              value=""
              placeholder={t("comments.addPlaceholder")}
              ariaLabel={t("comments.add")}
              autoFocus={focusNew}
              onChange={setDraft}
              onUploadingChange={setUploading}
              onSubmit={submit}
              // Like the other fields: the first Escape leaves the box, the next one closes the panel.
              onCancel={() => {
                if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
              }}
            />
          </AttachmentsSource>
        </Suspense>
      </div>
      {error && <ErrorText>{t("comments.saveError")}</ErrorText>}
      <div className="flex justify-end">
        <Button
          type="button"
          size="sm"
          disabled={draft.trim() === "" || create.isPending || uploading}
          onClick={() => submit(draft)}
        >
          {t("comments.send")}
        </Button>
      </div>
    </div>
  );
}

function CommentItem({
  comment,
  name,
  canEdit,
  canDelete,
  mutations,
}: {
  comment: TaskComment;
  name: string;
  canEdit: boolean;
  canDelete: boolean;
  mutations: Mutations;
}) {
  const { t, i18n } = useTranslation();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(comment.body);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState(false);
  const editIcon = useIconHover();
  const deleteIcon = useIconHover();

  function save(markdown: string) {
    if (markdown.trim() === "" || mutations.update.isPending) return;
    if (markdown === comment.body) {
      setEditing(false);
      return;
    }
    setError(null);
    mutations.update.mutate(
      { id: comment.id, body: markdown },
      {
        onSuccess: () => setEditing(false),
        onError: () => setError(t("comments.saveError")),
      },
    );
  }

  return (
    <li className="flex gap-3">
      <UserAvatar name={name} className="mt-0.5" />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 text-sm">
          <span className="font-medium">{name}</span>
          <RelativeTime iso={comment.createdAt} className="text-xs text-muted-foreground" />
          {comment.editedAt && (
            <span
              className="text-xs text-muted-foreground"
              title={t("comments.editedAt", {
                date: formatExact(new Date(comment.editedAt), i18n.language),
              })}
            >
              {t("comments.edited")}
            </span>
          )}
          {!editing && (canEdit || canDelete) && (
            <span className="ml-auto flex gap-0.5">
              {canEdit && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label={t("comments.edit")}
                  onClick={() => {
                    setDraft(comment.body);
                    setEditing(true);
                  }}
                  {...editIcon.triggerProps}
                >
                  <PencilIcon ref={editIcon.ref} size={14} />
                </Button>
              )}
              {canDelete && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label={t("comments.delete")}
                  onClick={() => setConfirmDelete(true)}
                  {...deleteIcon.triggerProps}
                >
                  <Trash2Icon ref={deleteIcon.ref} size={14} />
                </Button>
              )}
            </span>
          )}
        </div>
        {deleteError && <ErrorText>{t("comments.deleteError")}</ErrorText>}
        {editing ? (
          <div className="mt-1 flex flex-col gap-2" {...{ [FIELD_ATTR]: "" }}>
            <Suspense fallback={editorFallback}>
              <AttachmentsSource value="comment">
                <LazyRichTextEditor
                  value={comment.body}
                  placeholder={t("comments.addPlaceholder")}
                  ariaLabel={t("comments.editLabel")}
                  autoFocus
                  onChange={setDraft}
                  onSubmit={save}
                  onCancel={() => setEditing(false)}
                />
              </AttachmentsSource>
            </Suspense>
            {error && <ErrorText>{error}</ErrorText>}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setEditing(false)}>
                {t("comments.cancel")}
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={draft.trim() === "" || mutations.update.isPending}
                onClick={() => save(draft)}
              >
                {t("comments.save")}
              </Button>
            </div>
          </div>
        ) : (
          <Suspense fallback={<Skeleton className="h-5 w-2/3" />}>
            <LazyRichText markdown={comment.body} />
          </Suspense>
        )}
      </div>
      <Dialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("comments.delete")}</DialogTitle>
            <DialogDescription>{t("comments.deleteDescription")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmDelete(false)}>
              {t("comments.deleteCancel")}
            </Button>
            <Button
              variant="destructive"
              disabled={mutations.remove.isPending}
              onClick={() => {
                setDeleteError(false);
                mutations.remove.mutate(comment.id, {
                  onSettled: () => setConfirmDelete(false),
                  onError: () => setDeleteError(true),
                });
              }}
            >
              {t("comments.deleteConfirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </li>
  );
}

/** Comments of a task, oldest first, with the add box. Edit and delete follow `comment.*` on the comment's author. */
export function Comments({ taskId, workspaceId }: { taskId: string; workspaceId: string }) {
  const { t } = useTranslation();
  const can = useCan(workspaceId);
  const comments = useQuery(commentsQuery(taskId));
  const memberName = useMemberName(workspaceId);
  const mutations = useCommentMutations(taskId);

  return (
    <div className="flex flex-col gap-4">
      {comments.isError && !comments.data && <ErrorText>{t("comments.loadError")}</ErrorText>}
      {comments.isPending && <Skeleton className="h-12 w-full" />}
      {comments.data && comments.data.length === 0 && (
        <p className="text-sm text-muted-foreground">{t("comments.empty")}</p>
      )}
      {comments.data && comments.data.length > 0 && (
        <ul className="flex flex-col gap-4">
          {comments.data.map((comment) => {
            const target = { authorId: comment.authorId };
            return (
              <CommentItem
                key={comment.id}
                comment={comment}
                name={memberName(comment.authorId, true, comment.authorIsSuperAdmin)}
                canEdit={can("comment.update", target)}
                canDelete={can("comment.delete", target)}
                mutations={mutations}
              />
            );
          })}
        </ul>
      )}
      {can("comment.create") && <AddComment create={mutations.create} />}
    </div>
  );
}
