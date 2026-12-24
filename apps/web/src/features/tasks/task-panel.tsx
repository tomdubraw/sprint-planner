import { CircleCheckIcon } from "@animateicons/react/lucide/circle-check-icon";
import { CircleIcon } from "@animateicons/react/lucide/circle-icon";
import { EllipsisIcon } from "@animateicons/react/lucide/ellipsis-icon";
import { LinkIcon } from "@animateicons/react/lucide/link-icon";
import { RocketIcon } from "@animateicons/react/lucide/rocket-icon";
import { Trash2Icon } from "@animateicons/react/lucide/trash-2-icon";
import { XIcon } from "@animateicons/react/lucide/x-icon";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouterState } from "@tanstack/react-router";
import {
  type KeyboardEvent,
  type ReactNode,
  Suspense,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { ApiError, api, errorDetail } from "@/api/client";
import { activityQuery } from "@/api/queries/activity";
import { backlogQuery } from "@/api/queries/backlog";
import { type TaskDetail, type TaskPatch, taskQuery } from "@/api/queries/board";
import { fieldsQuery } from "@/api/queries/fields";
import { membersQuery } from "@/api/queries/members";
import { columnsQuery } from "@/api/queries/projects";
import { ErrorText } from "@/components/field";
import { LazyRichText, LazyRichTextEditor } from "@/components/rich-text/lazy";
import { PRIORITIES, PriorityIcon } from "@/components/task/priority-icon";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { UserAvatar } from "@/components/user-avatar";
import { useIconHover } from "@/lib/use-icon-hover";
import { AttachmentsProvider, AttachmentsSource } from "../attachments/attachments-context";
import { AttachmentsSection } from "../attachments/attachments-section";
import { memberLabel } from "../members/member-label";
import { useCan } from "../permissions/use-can";
import { ActivityTabs } from "./activity-tabs";
import { FIELD_ATTR } from "./field-attr";
import { FieldProperty } from "./field-property";
import { LabelsProperty } from "./labels-property";
import { RelationsBlock } from "./relations-block";
import { useOpenSubtasksWarning } from "./subtasks";
import { SubtasksBlock } from "./subtasks-block";
import { TaskDateProperty } from "./task-date-property";
import { useTaskParam } from "./use-task-param";

const UNASSIGNED = "__none__";

type Option = { value: string; label: string; icon: ReactNode };

/** A property row: a text label and a dropdown button showing the current value. */
function PropertySelect({
  label,
  options,
  value,
  disabled,
  onChange,
}: {
  label: string;
  options: Option[];
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const id = useId();
  const current = options.find((option) => option.value === value);
  return (
    <div className="flex min-h-8 items-center gap-2">
      <span id={`${id}-label`} className="w-24 shrink-0 text-sm text-muted-foreground">
        {label}
      </span>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            disabled={disabled}
            aria-labelledby={`${id}-label ${id}-value`}
            className="min-w-0 justify-start font-normal disabled:opacity-100"
          >
            {current?.icon}
            <span id={`${id}-value`} className="truncate">
              {current?.label}
            </span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuRadioGroup
            value={value}
            onValueChange={(next) => next !== value && onChange(next)}
          >
            {options.map((option) => (
              <DropdownMenuRadioItem key={option.value} value={option.value}>
                <span aria-hidden className="contents">
                  {option.icon}
                </span>
                {option.label}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function CopyLinkButton() {
  const { t } = useTranslation();
  const href = useRouterState({ select: (state) => state.location.href });
  const { ref, triggerProps } = useIconHover();
  async function copy() {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}${href}`);
      toast.success(t("task.linkCopied"));
    } catch {
      toast.error(t("common.error"));
    }
  }
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      aria-label={t("task.copyLink")}
      onClick={copy}
      {...triggerProps}
    >
      <LinkIcon ref={ref} size={16} />
    </Button>
  );
}

function MoreMenu({ onDelete }: { onDelete: () => void }) {
  const { t } = useTranslation();
  const { ref, triggerProps } = useIconHover();
  const item = useIconHover();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={t("task.more")}
          {...triggerProps}
        >
          <EllipsisIcon ref={ref} size={16} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem variant="destructive" onSelect={onDelete} {...item.triggerProps}>
          <Trash2Icon ref={item.ref} size={16} />
          {t("task.delete")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Header({
  taskKey,
  parent,
  actions,
  onClose,
}: {
  taskKey?: string;
  /** Set on a subtask: a link back to its parent. */
  parent?: { id: string; key: string; title: string } | null;
  actions?: ReactNode;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { ref, triggerProps } = useIconHover();
  const { openTask } = useTaskParam();
  return (
    <div className="flex h-12 shrink-0 items-center justify-between border-b px-4">
      <span className="flex items-center gap-1 font-mono text-sm text-muted-foreground">
        {parent && (
          <>
            <button
              type="button"
              title={parent.title}
              aria-label={t("subtasks.openParent", { key: parent.key })}
              className="rounded underline-offset-2 outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => openTask(parent.id)}
            >
              {parent.key}
            </button>
            <span aria-hidden>/</span>
          </>
        )}
        {taskKey}
      </span>
      <div className="flex items-center gap-1">
        {actions}
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={t("task.close")}
          onClick={onClose}
          {...triggerProps}
        >
          <XIcon ref={ref} size={16} />
        </Button>
      </div>
    </div>
  );
}

function Description({
  value,
  editable,
  label,
  placeholder,
  onChange,
  onCommit,
  onAttachmentInserted,
  onCancel,
}: {
  value: string;
  editable: boolean;
  label: string;
  placeholder: string;
  onChange: (markdown: string) => void;
  onCommit: () => void;
  /** A file just landed in the text while the editor had no focus: `markdown` is the text to save now. */
  onAttachmentInserted: (markdown: string) => void;
  onCancel: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const fallback = <Skeleton className="h-24 w-full" />;
  if (!editable)
    return (
      <section aria-label={label} className="px-2">
        {value !== "" && (
          <Suspense fallback={fallback}>
            <LazyRichText markdown={value} />
          </Suspense>
        )}
      </section>
    );
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: focusout bubbles from the editor and its toolbar
    <div
      ref={box}
      {...{ [FIELD_ATTR]: "" }}
      // The description saves when focus leaves the whole editor (toolbar included).
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) onCommit();
      }}
    >
      <Suspense fallback={fallback}>
        <AttachmentsSource value="description">
          <LazyRichTextEditor
            value={value}
            placeholder={placeholder}
            ariaLabel={label}
            onChange={onChange}
            onAttachmentInserted={(markdown) => {
              // With the focus inside, the blur that ends the edit saves the text, picture included.
              if (!box.current?.contains(document.activeElement)) onAttachmentInserted(markdown);
            }}
            onSubmit={() => {
              // Leaving the field saves it; a second save path would send the same PATCH twice.
              if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
            }}
            onCancel={onCancel}
          />
        </AttachmentsSource>
      </Suspense>
    </div>
  );
}

function TaskBody({
  task,
  workspaceId,
  projectId,
  onClose,
}: {
  task: TaskDetail;
  workspaceId: string;
  projectId: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const can = useCan(workspaceId);
  const columns = useQuery(columnsQuery(projectId));
  const warnOpenSubtasks = useOpenSubtasksWarning();
  const members = useQuery({ ...membersQuery(workspaceId), enabled: workspaceId !== "" });
  const backlog = useQuery(backlogQuery(projectId));
  const fields = useQuery(fieldsQuery(projectId));
  const [title, setTitle] = useState(task.title);
  const [description, setDescription] = useState(task.description ?? "");
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const cancelled = useRef(false);
  // Bumped to remount the editor on its original text when an edit is cancelled.
  const [descEpoch, setDescEpoch] = useState(0);

  const target = { authorId: task.authorId };
  const canUpdate = can("task.update", target);
  const canAssign = can("task.assign", target);
  const canMove = can("task.move", target);
  const canDelete = can("task.delete", target);

  const refresh = async () => {
    await Promise.all([
      client.invalidateQueries({ queryKey: ["projects", projectId] }),
      // Exact: the comments live under the same key prefix and a field edit does not change them.
      client.invalidateQueries({ queryKey: taskQuery(task.id).queryKey, exact: true }),
      client.invalidateQueries({ queryKey: activityQuery(task.id).queryKey }),
    ]);
  };
  // What the server holds, or is about to: a save is skipped when the text is already that.
  const savedDescription = useRef(task.description ?? "");
  useEffect(() => {
    savedDescription.current = task.description ?? "";
  }, [task.description]);
  function saveDescription(markdown: string) {
    if (markdown === savedDescription.current) return;
    savedDescription.current = markdown;
    patch.mutate({ description: markdown === "" ? null : markdown });
  }
  const patch = useMutation({
    mutationFn: async (body: TaskPatch) => {
      const { response } = await api.PATCH("/api/tasks/{taskId}", {
        params: { path: { taskId: task.id } },
        body,
      });
      if (!response.ok) throw new ApiError(response.status);
    },
    onMutate: () => setError(null),
    onSuccess: refresh,
    onError: async (e, body) => {
      // A failed save is tried again by the next blur.
      if ("description" in body) savedDescription.current = task.description ?? "";
      setError(
        e instanceof ApiError && e.status === 400 && "assigneeId" in body
          ? t("task.assigneeError")
          : t("task.saveError"),
      );
      await refresh();
    },
  });
  const moveToColumn = useMutation({
    mutationFn: async (columnId: string) => {
      const { response } = await api.POST("/api/tasks/{taskId}/move-board", {
        params: { path: { taskId: task.id } },
        body: { columnId },
      });
      if (!response.ok) throw new ApiError(response.status);
    },
    onMutate: () => setError(null),
    onSuccess: async (_data, columnId) => {
      // Allowed, but the parent now looks done while some of its subtasks are not.
      const isDone = (id: string) => columns.data?.find((c) => c.id === id)?.isDone === true;
      if (isDone(columnId) && !isDone(task.columnId))
        warnOpenSubtasks(task.subtasks.filter((subtask) => !subtask.done).length);
      await refresh();
    },
    onError: async () => {
      setError(t("task.saveError"));
      await refresh();
    },
  });
  const remove = useMutation({
    mutationFn: async () => {
      const { response, error } = await api.DELETE("/api/tasks/{taskId}", {
        params: { path: { taskId: task.id } },
      });
      if (!response.ok) throw new ApiError(response.status, errorDetail(error));
    },
    onSuccess: async () => {
      setConfirmDelete(false);
      onClose();
      await client.invalidateQueries({ queryKey: ["projects", projectId] });
    },
    onError: (e) => {
      setConfirmDelete(false);
      // In "own" scope, a subtask written by someone else keeps the parent.
      const blocked = e instanceof ApiError && e.detail?.startsWith("Subtasks of other members");
      setError(t(blocked ? "task.deleteBlockedBySubtasks" : "task.deleteError"));
    },
  });

  const eligible = (members.data ?? []).filter(
    (m) =>
      m.userId === task.assigneeId ||
      (!m.disabled &&
        (m.roleKey === "owner" ||
          m.projectAccess === "all" ||
          m.projectAccess.projectIds.includes(projectId))),
  );
  const dateChange = (field: "startDate" | "dueDate") => (value: string | null) =>
    patch.mutate({ [field]: value });

  function commitTitle() {
    if (cancelled.current) {
      cancelled.current = false;
      return;
    }
    const trimmed = title.trim();
    if (trimmed === "") setTitle(task.title);
    else if (trimmed !== task.title) patch.mutate({ title: trimmed });
  }
  function titleKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter") e.currentTarget.blur();
    else if (e.key === "Escape") {
      cancelled.current = true;
      setTitle(task.title);
      e.currentTarget.blur();
    }
  }

  const statusOptions: Option[] = (columns.data ?? []).map((column) => ({
    value: column.id,
    label: column.name,
    icon: column.isDone ? (
      <CircleCheckIcon size={16} className="text-emerald-500" />
    ) : (
      <CircleIcon size={16} className="text-muted-foreground" />
    ),
  }));
  const priorityOptions: Option[] = PRIORITIES.map((priority) => ({
    value: priority,
    label: t(`task.priority.${priority}`),
    icon: <PriorityIcon priority={priority} />,
  }));
  const assigneeOptions: Option[] = [
    {
      value: UNASSIGNED,
      label: t("task.unassigned"),
      icon: <UserAvatar name={null} className="size-4" />,
    },
    ...eligible.map((member) => ({
      value: member.userId,
      label: memberLabel(t, member.name, member.disabled),
      icon: <UserAvatar name={member.name} className="size-4 text-[8px]" />,
    })),
  ];
  const sprintName = backlog.data
    ? task.sprintId === null
      ? t("task.inBacklog")
      : ([...backlog.data.sprints, ...backlog.data.closedSprints].find(
          (sprint) => sprint.id === task.sprintId,
        )?.name ?? null)
    : null;

  return (
    <>
      <Header
        taskKey={task.key}
        parent={task.parent}
        onClose={onClose}
        actions={
          <>
            <CopyLinkButton />
            {canDelete && <MoreMenu onDelete={() => setConfirmDelete(true)} />}
          </>
        }
      />
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto md:flex-row md:overflow-hidden">
        <div className="flex min-w-0 flex-1 flex-col gap-3 p-4 max-md:flex-none md:overflow-y-auto">
          {error && <ErrorText>{error}</ErrorText>}
          <input
            {...{ [FIELD_ATTR]: "" }}
            aria-label={t("task.title")}
            className="w-full rounded-md border border-transparent bg-transparent px-2 py-1 text-xl font-semibold outline-none transition-colors hover:border-border focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-default disabled:hover:border-transparent"
            value={title}
            disabled={!canUpdate}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={titleKey}
            onBlur={commitTitle}
          />
          <AttachmentsProvider taskId={task.id} workspaceId={workspaceId} authorId={task.authorId}>
            <Description
              key={descEpoch}
              label={t("task.description")}
              placeholder={t("task.descriptionPlaceholder")}
              value={task.description ?? ""}
              editable={canUpdate}
              onChange={setDescription}
              onCancel={() => {
                setDescription(task.description ?? "");
                setDescEpoch((n) => n + 1);
              }}
              onCommit={() => saveDescription(description)}
              onAttachmentInserted={(markdown) => {
                setDescription(markdown);
                saveDescription(markdown);
              }}
            />
            <AttachmentsSection taskId={task.id} workspaceId={workspaceId} />
            {task.parent === null && (
              <SubtasksBlock task={task} workspaceId={workspaceId} projectId={projectId} />
            )}
            <RelationsBlock task={task} workspaceId={workspaceId} projectId={projectId} />
            <ActivityTabs taskId={task.id} workspaceId={workspaceId} />
          </AttachmentsProvider>
        </div>
        <div className="flex shrink-0 flex-col gap-1 border-t p-4 md:w-64 md:border-t-0 md:border-l md:overflow-y-auto">
          <PropertySelect
            label={t("task.status")}
            options={statusOptions}
            value={task.columnId}
            disabled={!canMove || moveToColumn.isPending}
            onChange={(columnId) => moveToColumn.mutate(columnId)}
          />
          <PropertySelect
            label={t("task.priorityLabel")}
            options={priorityOptions}
            value={task.priority}
            disabled={!canUpdate}
            onChange={(priority) => patch.mutate({ priority: priority as TaskDetail["priority"] })}
          />
          <PropertySelect
            label={t("task.assignee")}
            options={assigneeOptions}
            value={task.assigneeId ?? UNASSIGNED}
            disabled={!canAssign}
            onChange={(id) => patch.mutate({ assigneeId: id === UNASSIGNED ? null : id })}
          />
          <LabelsProperty task={task} workspaceId={workspaceId} />
          {sprintName !== null && (
            <div className="flex min-h-8 items-center gap-2">
              <span className="w-24 shrink-0 text-sm text-muted-foreground">
                {t("task.sprint")}
              </span>
              <span className="flex min-w-0 items-center gap-2 px-2 text-sm">
                <RocketIcon size={16} className="shrink-0 text-muted-foreground" />
                <span className="truncate">{sprintName}</span>
              </span>
            </div>
          )}
          <TaskDateProperty
            label={t("task.startDate")}
            value={task.startDate}
            disabled={!canUpdate}
            onChange={dateChange("startDate")}
          />
          <TaskDateProperty
            label={t("task.dueDate")}
            value={task.dueDate}
            disabled={!canUpdate}
            onChange={dateChange("dueDate")}
          />
          {(fields.data ?? []).map((field) => (
            <FieldProperty
              key={field.id}
              field={field}
              value={task.fieldValues[field.id]}
              task={task}
              workspaceId={workspaceId}
            />
          ))}
        </div>
      </div>
      <Dialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("task.delete")}</DialogTitle>
            <DialogDescription>
              {task.subtasks.length > 0
                ? t("subtasks.deleteDescription", { count: task.subtasks.length })
                : t("task.deleteDescription")}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmDelete(false)}>
              {t("task.deleteCancel")}
            </Button>
            <Button
              variant="destructive"
              disabled={remove.isPending}
              onClick={() => remove.mutate()}
            >
              {t("task.deleteConfirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Sheet editing one task; fields save on blur / change. Rendered while a task is open. */
export function TaskPanel({
  taskId,
  projectId,
  workspaceId,
  onClose,
}: {
  taskId: string;
  projectId: string;
  workspaceId: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const task = useQuery(taskQuery(taskId));
  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        side="right"
        showCloseButton={false}
        aria-describedby={undefined}
        className="w-full gap-0 sm:max-w-none md:w-[720px] md:max-w-[720px]"
        onEscapeKeyDown={(event) => {
          // Escape inside the title or description cancels the edit, it does not close the panel.
          if (event.target instanceof HTMLElement && event.target.closest(`[${FIELD_ATTR}]`))
            event.preventDefault();
        }}
      >
        <SheetTitle className="sr-only">{t("task.panel")}</SheetTitle>
        {task.data ? (
          <TaskBody
            // Remount when the task changes so local drafts never leak between tasks.
            key={task.data.id}
            task={task.data}
            workspaceId={workspaceId}
            projectId={projectId}
            onClose={onClose}
          />
        ) : (
          <>
            <Header onClose={onClose} />
            <div className="p-4">
              {task.isPending && <p>{t("common.loading")}</p>}
              {task.isError && <ErrorText>{t("task.loadError")}</ErrorText>}
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
