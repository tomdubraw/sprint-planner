import { useQuery } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { type ActivityEntry, activityQuery } from "@/api/queries/activity";
import { ErrorText } from "@/components/field";
import { RelativeTime } from "@/components/relative-time";
import { PRIORITIES } from "@/components/task/priority-icon";
import { Skeleton } from "@/components/ui/skeleton";
import { useMemberName } from "./use-member-name";

const RELATIONS = ["blocks", "blocked_by", "relates"];

type Ctx = { t: TFunction; locale: string; actor: string; member: (id: string) => string };

const isString = (v: unknown): v is string => typeof v === "string";
const isStrings = (v: unknown): v is string[] => Array.isArray(v) && v.every(isString);
/** `{ id, name }` as written for a column or a sprint; `null` stands for the backlog. */
const refName = (v: unknown): string | null | undefined =>
  v === null
    ? null
    : typeof v === "object" && isString((v as { name?: unknown }).name)
      ? (v as { name: string }).name
      : undefined;

// One formatter per language, built on first use.
const dayFormats = new Map<string, Intl.DateTimeFormat>();
const listFormats = new Map<string, Intl.ListFormat>();
function cached<T>(cache: Map<string, T>, locale: string, make: () => T): T {
  let value = cache.get(locale);
  if (value === undefined) {
    value = make();
    cache.set(locale, value);
  }
  return value;
}

function formatDay(day: string, locale: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return day;
  return cached(
    dayFormats,
    locale,
    () => new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }),
  ).format(date);
}

function fieldChange(c: Ctx, data: Record<string, unknown>): string | null {
  const { field, from, to } = data;
  if (field === "description") return c.t("activity.field_changed.description", { actor: c.actor });
  const values = (show: (v: string | null) => string) => {
    if (!(isString(from) || from === null) || !(isString(to) || to === null)) return null;
    return { actor: c.actor, from: show(from), to: show(to) };
  };
  const day = (v: string | null) => (v === null ? c.t("task.noDate") : formatDay(v, c.locale));
  switch (field) {
    case "title": {
      const v = values((x) => x ?? "");
      return v && c.t("activity.field_changed.title", v);
    }
    case "priority": {
      const v = values((x) =>
        x === null
          ? ""
          : (PRIORITIES as readonly string[]).includes(x)
            ? c.t(`task.priority.${x}`)
            : x,
      );
      return v && c.t("activity.field_changed.priority", v);
    }
    case "startDate":
    case "dueDate": {
      const v = values(day);
      return v && c.t(`activity.field_changed.${field}`, v);
    }
    case "assignee": {
      const v = values((x) => (x === null ? c.t("task.unassigned") : c.member(x)));
      return v && c.t("activity.field_changed.assignee", v);
    }
    default:
      return null;
  }
}

function labelsChange(c: Ctx, data: Record<string, unknown>): string | null {
  const { added, removed } = data;
  if (!isStrings(added) || !isStrings(removed)) return null;
  const list = (names: string[]) =>
    cached(
      listFormats,
      c.locale,
      () => new Intl.ListFormat(c.locale, { style: "long", type: "conjunction" }),
    ).format(names);
  if (added.length > 0 && removed.length > 0)
    return c.t("activity.labels_changed", {
      actor: c.actor,
      added: list(added),
      removed: list(removed),
    });
  if (added.length > 0)
    return c.t("activity.labels_added", {
      actor: c.actor,
      count: added.length,
      labels: list(added),
    });
  if (removed.length > 0)
    return c.t("activity.labels_removed", {
      actor: c.actor,
      count: removed.length,
      labels: list(removed),
    });
  return null;
}

/** One translated sentence per entry type; `null` (unknown type, unexpected data) falls back to a generic line. */
function sentence(c: Ctx, { type, data }: ActivityEntry): string {
  const generic = () => c.t("activity.unknown", { actor: c.actor });
  const named = (key: string) => c.t(key, { actor: c.actor });
  switch (type) {
    case "created":
    case "comment_added":
      return named(`activity.${type}`);
    case "field_changed":
      return fieldChange(c, data) ?? generic();
    case "status_changed":
    case "sprint_changed": {
      const from = refName(data.from);
      const to = refName(data.to);
      if (from === undefined || to === undefined) return generic();
      if (type === "status_changed" && (from === null || to === null)) return generic();
      const show = (name: string | null) => name ?? c.t("task.inBacklog");
      return c.t(`activity.${type}`, { actor: c.actor, from: show(from), to: show(to) });
    }
    case "project_moved":
      if (!isString(data.toKey)) return generic();
      return isString(data.fromKey)
        ? c.t("activity.project_moved", { actor: c.actor, from: data.fromKey, to: data.toKey })
        : c.t("activity.project_movedHidden", { actor: c.actor, to: data.toKey });
    case "subtask_added":
    case "subtask_removed":
      return isString(data.key)
        ? c.t(`activity.${type}`, { actor: c.actor, key: data.key })
        : generic();
    case "attachment_added":
    case "attachment_removed":
      return isString(data.filename)
        ? c.t(`activity.${type}`, { actor: c.actor, filename: data.filename })
        : generic();
    case "labels_changed":
      return labelsChange(c, data) ?? generic();
    case "relation_added":
    case "relation_removed":
      return isString(data.type) && RELATIONS.includes(data.type) && isString(data.key)
        ? c.t(`activity.${type}.${data.type}`, { actor: c.actor, key: data.key })
        : generic();
    case "field_value_changed":
      return isString(data.field)
        ? c.t("activity.field_value_changed", { actor: c.actor, field: data.field })
        : generic();
    default:
      return generic();
  }
}

/** The history of a task, oldest first, one translated line per entry. */
export function ActivityList({ taskId, workspaceId }: { taskId: string; workspaceId: string }) {
  const { t, i18n } = useTranslation();
  const activity = useQuery(activityQuery(taskId));
  const memberName = useMemberName(workspaceId);
  const member = (id: string) => memberName(id);

  if (!activity.data)
    return activity.isError ? (
      <ErrorText>{t("activity.loadError")}</ErrorText>
    ) : (
      <Skeleton className="h-16 w-full" />
    );
  if (activity.data.length === 0)
    return <p className="text-sm text-muted-foreground">{t("activity.empty")}</p>;
  return (
    <ul className="flex flex-col gap-2">
      {activity.data.map((entry) => (
        <li key={entry.id} className="flex items-baseline justify-between gap-3 text-sm">
          <span>
            {sentence(
              {
                t,
                locale: i18n.language,
                actor: memberName(entry.actorId, true, entry.actorIsSuperAdmin),
                member,
              },
              entry,
            )}
          </span>
          <RelativeTime iso={entry.createdAt} className="shrink-0 text-xs text-muted-foreground" />
        </li>
      ))}
    </ul>
  );
}
