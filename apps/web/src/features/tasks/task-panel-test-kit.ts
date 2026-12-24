import type { QueryClient } from "@tanstack/react-query";
import { HttpResponse, http } from "msw";
import { capabilityHandlers, project } from "../../test/fixtures";
import { server } from "../../test/setup";

export const base = {
  id: "t1",
  projectId: "p1",
  key: "APP-1",
  number: 1,
  title: "Export PDF",
  description: null,
  columnId: "c1",
  priority: "high",
  assigneeId: null as string | null,
  authorId: "u1",
  sprintId: null,
  planRank: "a",
  boardRank: "a",
  startDate: null,
  dueDate: null,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
  labelIds: [] as string[],
  descriptionVersion: 1,
  fieldValues: {} as Record<string, string | number | boolean | string[]>,
};

/** The task as a backlog row. */
export const listed = { ...base, parent: null, subtasks: { total: 0, done: 0 } };

export function setup(
  role: "admin" | "reader",
  extra: Parameters<typeof server.use> = [],
  detail: Omit<typeof base, "description"> & { description: string | null } = base,
) {
  server.use(
    ...capabilityHandlers(role),
    http.get("/api/projects/p1", () => HttpResponse.json(project)),
    http.get("/api/projects/p1/backlog", () =>
      HttpResponse.json({
        sprints: [],
        backlog: { tasks: [listed] },
        closedSprints: [],
      }),
    ),
    http.get("/api/projects/p1/columns", () =>
      HttpResponse.json([
        { id: "c1", projectId: "p1", name: "To do", isDone: false, position: 0 },
        { id: "c2", projectId: "p1", name: "Done", isDone: true, position: 1 },
      ]),
    ),
    http.get("/api/tasks/t1", () =>
      HttpResponse.json({ parent: null, subtasks: [], relations: [], ...detail }),
    ),
    http.get("/api/tasks/t1/comments", () => HttpResponse.json([])),
    http.get("/api/tasks/t1/activity", () =>
      HttpResponse.json([
        {
          id: "a1",
          type: "created",
          actorId: "u9",
          data: {},
          createdAt: "2026-12-01T00:00:00.000Z",
        },
      ]),
    ),
    http.get("/api/workspaces/w1/members", () =>
      HttpResponse.json([
        { userId: "u9", name: "Marie", image: null, roleKey: "editor", projectAccess: "all" },
        {
          userId: "u8",
          name: "Elsewhere",
          image: null,
          roleKey: "editor",
          projectAccess: { projectIds: ["other"] },
        },
      ]),
    ),
    ...extra,
  );
}

type Fields = Record<string, unknown>;

/**
 * A task the way the API keeps it: its description has a version, a stale PATCH gets a 409 and changes
 * nothing. Register `handlers` with `server.use` after `setup`, so they win over its static task.
 */
export function liveTask(
  initial: typeof base | (Omit<typeof base, "description"> & { description: string }),
) {
  const state: Fields & { description: string | null; descriptionVersion: number } = { ...initial };
  const bodies: Array<Record<string, unknown>> = [];
  let gate: Promise<void> | null = null;
  const detail = () => ({ parent: null, subtasks: [], relations: [], ...state });
  return {
    state,
    bodies,
    handlers: [
      http.get("/api/tasks/t1", () => HttpResponse.json(detail())),
      http.patch("/api/tasks/t1", async ({ request }) => {
        const body = (await request.json()) as Fields & {
          description?: string | null;
          descriptionVersion?: number;
        };
        bodies.push(body);
        await gate;
        if ("description" in body && body.description !== state.description) {
          if ((body.descriptionVersion ?? 0) < state.descriptionVersion)
            return HttpResponse.json(
              { error: { code: "CONFLICT", message: "Description was modified" } },
              { status: 409 },
            );
          state.description = body.description ?? null;
          state.descriptionVersion += 1;
        }
        if (typeof body.title === "string") state.title = body.title;
        return HttpResponse.json(detail());
      }),
    ],
    /** Someone else's change, not yet known to the client. */
    change(fields: Fields) {
      Object.assign(state, fields);
      if ("description" in fields) state.descriptionVersion += 1;
    },
    /** Holds every PATCH until the returned function is called. */
    hold() {
      let release: () => void = () => {};
      gate = new Promise<void>((resolve) => {
        release = () => {
          gate = null;
          resolve();
        };
      });
      return release;
    },
  };
}

/** Makes the open panel read the task again, as a live signal does. */
export const refetchTask = (queryClient: QueryClient) =>
  queryClient.invalidateQueries({ queryKey: ["tasks", "t1"], exact: true });
