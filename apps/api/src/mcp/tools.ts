import { McpServer } from "@modelcontextprotocol/server";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { commentBody } from "../comments/routes";
import type { CommentDto } from "../comments/service";
import type { SessionUser } from "../http/auth-hooks";
import type { LabelDto } from "../labels/service";
import type { listColumns } from "../projects/columns-service";
import type { getProject } from "../projects/service";
import { closeSprintBody, createSprintBody, startSprintBody } from "../sprints/routes";
import {
  bulkMovePlanBody,
  createTaskBody,
  moveBoardBody,
  movePlanBody,
  updateTaskBody,
} from "../tasks/routes";
import { DEFAULT_SEARCH_LIMIT, MAX_SEARCH_LIMIT } from "../tasks/search";
import type { TaskDetail, TaskDto } from "../tasks/service";
import type { BacklogView, BoardView } from "../views/service";
import type { listMembers } from "../workspaces/service";

const INSTRUCTIONS = `Sprint Planner: projects planned in sprints. Start with list_workspaces, then list_projects and get_project, which gives the ids of the columns, sprints, labels and members of a project.
People name a task by its key (WEB-12), the tools take its id: find it with search_tasks or list_tasks.`;

/** Un id entre dans un chemin : `/`, `..` ou `?` mèneraient à une autre route. */
const id = z.string().regex(/^[A-Za-z0-9_-]+$/);
const offset = z.number().int().min(0).default(0);

/** Erreur rendue à l'agent telle quelle ; toute autre est journalisée et masquée. */
class ToolError extends Error {}

const shortTask = (t: TaskDto) => ({
  id: t.id,
  key: t.key,
  title: t.title,
  columnId: t.columnId,
  sprintId: t.sprintId,
  parentId: t.parentId,
  assigneeId: t.assigneeId,
  priority: t.priority,
  startDate: t.startDate,
  dueDate: t.dueDate,
  descriptionVersion: t.descriptionVersion,
});

const READ = { readOnlyHint: true };
const WRITE = { destructiveHint: false };
/** Remplace ou clôt ce qui existe. */
const OVERWRITE = { destructiveHint: true };

/** Serveur d'une requête : chaque outil rejoue des routes REST avec l'en-tête reçu, donc ses droits. */
export function createMcpServer(app: FastifyInstance, authorization: string): McpServer {
  const server = new McpServer(
    { name: "sprint-planner", version: "0.0.0" },
    {
      capabilities: { tools: { listChanged: false } },
      instructions: INSTRUCTIONS,
      logger: app.log,
    },
  );

  async function call<T>(
    method: "GET" | "POST" | "PATCH",
    url: string,
    { body, query }: { body?: object; query?: Record<string, string> } = {},
  ): Promise<T> {
    const res = await app.inject({
      method,
      url,
      query,
      payload: body,
      headers: { authorization },
    });
    if (res.statusCode >= 400) {
      const { error } = res.json<{ error: { code: string; message: string } }>();
      throw new ToolError(`${error.code}: ${error.message}`);
    }
    return res.json<T>();
  }

  function tool<S extends z.ZodRawShape>(
    name: string,
    description: string,
    annotations: { readOnlyHint?: boolean; destructiveHint?: boolean },
    shape: S,
    run: (args: z.output<z.ZodObject<S, z.core.$strict>>) => Promise<unknown>,
  ) {
    const inputSchema: z.ZodObject<S, z.core.$strict> = z.strictObject(shape);
    server.registerTool(name, { description, inputSchema, annotations }, async (args) => {
      try {
        const result = await run(args as z.output<typeof inputSchema>);
        return { content: [{ type: "text", text: JSON.stringify(result) }] };
      } catch (err) {
        if (!(err instanceof ToolError)) app.log.error(err);
        const text = err instanceof ToolError ? err.message : "INTERNAL: Internal server error";
        return { isError: true, content: [{ type: "text", text }] };
      }
    });
  }

  tool("list_workspaces", "List the workspaces you can open.", READ, {}, () =>
    call("GET", "/api/workspaces"),
  );

  tool(
    "list_projects",
    "List the projects you can see in a workspace.",
    READ,
    { workspaceId: id },
    ({ workspaceId }) => call("GET", `/api/workspaces/${workspaceId}/projects`),
  );

  tool(
    "get_project",
    "Get what the other tools need about a project: its columns (the statuses of a task), open and closed sprints, labels, the members of its workspace, and you (`me`). For the tasks, use list_tasks.",
    READ,
    { projectId: id },
    async ({ projectId }) => {
      const project = await call<Awaited<ReturnType<typeof getProject>>>(
        "GET",
        `/api/projects/${projectId}`,
      );
      const workspace = `/api/workspaces/${project.workspaceId}`;
      // shortcut: the backlog loads every open task to list the sprints; add a sprint route if it gets slow.
      const [columns, backlog, labels, members, me] = await Promise.all([
        call<Awaited<ReturnType<typeof listColumns>>>("GET", `/api/projects/${projectId}/columns`),
        call<BacklogView>("GET", `/api/projects/${projectId}/backlog`),
        call<LabelDto[]>("GET", `${workspace}/labels`),
        call<Awaited<ReturnType<typeof listMembers>>>("GET", `${workspace}/members`),
        call<SessionUser>("GET", "/api/me"),
      ]);
      return {
        project,
        me: { userId: me.id, name: me.name },
        columns,
        sprints: backlog.sprints.map(({ tasks, ...sprint }) => sprint),
        closedSprints: backlog.closedSprints,
        labels,
        members: members.map(({ userId, name, roleName }) => ({ userId, name, roleName })),
      };
    },
  );

  tool(
    "list_tasks",
    'List the tasks of a project, without their descriptions (see get_task). View "backlog" (default): the open sprints then the backlog, parent tasks only, in plan order. View "board": the active sprint, column by column, subtasks included. Outside the active sprint, the subtasks of a task are in get_task, and no filter here matches them. `sprintId` is an open sprint, or "backlog" for the tasks without a sprint; for a closed sprint, use get_sprint. `total` counts every match, `limit` and `offset` choose the page.',
    READ,
    {
      projectId: id,
      view: z.enum(["backlog", "board"]).default("backlog"),
      sprintId: id.optional(),
      columnId: id.optional(),
      assigneeId: id.optional(),
      labelId: id.optional(),
      limit: z.number().int().min(1).max(200).default(50),
      offset,
    },
    async ({ projectId, view, sprintId, columnId, assigneeId, labelId, limit, offset }) => {
      let tasks: BacklogView["backlog"]["tasks"];
      if (view === "board") {
        const board = await call<BoardView>("GET", `/api/projects/${projectId}/board`);
        if (!board.sprint) throw new ToolError("NOT_FOUND: No active sprint");
        if (sprintId !== undefined && sprintId !== board.sprint.id) {
          throw new ToolError(
            "VALIDATION: The board shows the active sprint only: use the backlog view, or get_sprint for a closed sprint",
          );
        }
        tasks = board.columns.flatMap((c) => c.tasks);
      } else {
        const { sprints, backlog } = await call<BacklogView>(
          "GET",
          `/api/projects/${projectId}/backlog`,
        );
        const sections = [...sprints, { id: "backlog", ...backlog }].filter(
          (s) => sprintId === undefined || s.id === sprintId,
        );
        if (sections.length === 0) {
          throw new ToolError(
            "VALIDATION: Not an open sprint of this project: use get_sprint for a closed sprint",
          );
        }
        tasks = sections.flatMap((s) => s.tasks);
      }
      const found = tasks.filter(
        (t) =>
          (columnId === undefined || t.columnId === columnId) &&
          (assigneeId === undefined || t.assigneeId === assigneeId) &&
          (labelId === undefined || t.labelIds.includes(labelId)),
      );
      return {
        total: found.length,
        tasks: found.slice(offset, offset + limit).map((t) => ({
          ...shortTask(t),
          labelIds: t.labelIds,
          blocked: t.blocked,
          subtasks: t.subtasks,
        })),
      };
    },
  );

  tool(
    "search_tasks",
    "Search the tasks of every project you can see in a workspace, by key or title.",
    READ,
    {
      workspaceId: id,
      q: z.string(),
      limit: z.number().int().min(1).max(MAX_SEARCH_LIMIT).default(DEFAULT_SEARCH_LIMIT),
    },
    ({ workspaceId, q, limit }) =>
      call("GET", `/api/workspaces/${workspaceId}/tasks/search`, {
        query: { q, limit: String(limit) },
      }),
  );

  tool(
    "get_task",
    "Get a task: description and its version, subtasks, labels, relations and field values.",
    READ,
    { taskId: id },
    async ({ taskId }) => {
      const task = await call<TaskDetail>("GET", `/api/tasks/${taskId}`);
      return {
        ...task,
        subtasks: task.subtasks.map((t) => ({ ...shortTask(t), done: t.done })),
      };
    },
  );

  tool(
    "list_comments",
    "List the comments of a task, most recent first. `total` counts them all, `limit` and `offset` choose the page.",
    READ,
    { taskId: id, limit: z.number().int().min(1).max(50).default(10), offset },
    async ({ taskId, limit, offset }) => {
      const comments = await call<CommentDto[]>("GET", `/api/tasks/${taskId}/comments`);
      return {
        total: comments.length,
        comments: comments.reverse().slice(offset, offset + limit),
      };
    },
  );

  tool(
    "get_sprint",
    "Get a sprint. A closed one comes with the snapshot of its tasks at its close.",
    READ,
    { sprintId: id },
    ({ sprintId }) => call("GET", `/api/sprints/${sprintId}`),
  );

  tool(
    "create_task",
    "Create a task at the end of a sprint, or of the backlog without `sprintId`.",
    WRITE,
    { projectId: id, ...createTaskBody.shape },
    async ({ projectId, ...body }) =>
      shortTask(await call("POST", `/api/projects/${projectId}/tasks`, { body })),
  );

  tool(
    "update_task",
    "Change the title, description, priority, dates or assignee of a task; only the given fields change. `description` replaces the whole text and requires the `descriptionVersion` read with it in get_task: on CONFLICT, read the task again. To change the status or the sprint, use the move tools.",
    OVERWRITE,
    { taskId: id, ...updateTaskBody.shape },
    async ({ taskId, ...body }) => shortTask(await call("PATCH", `/api/tasks/${taskId}`, { body })),
  );

  const neighbours =
    "`afterTaskId` is the task just before the new place, `beforeTaskId` the one just after. Both are optional: without them, the task goes to the end. One is enough; two must be adjacent.";

  tool(
    "move_task_on_board",
    `Move a task to a column of the board: status, order or both. ${neighbours} Read them in list_tasks without a filter, board view, for a task of the active sprint only; for any other task, give no neighbour.`,
    WRITE,
    { taskId: id, ...moveBoardBody.shape },
    async ({ taskId, ...body }) =>
      shortTask(await call("POST", `/api/tasks/${taskId}/move-board`, { body })),
  );

  tool(
    "move_task_in_backlog",
    `Move a task to a sprint, or to the backlog with \`sprintId: null\`: sprint, order or both. Its subtasks follow. ${neighbours} Read them in list_tasks without a filter, backlog view.`,
    WRITE,
    { taskId: id, ...movePlanBody.shape },
    async ({ taskId, ...body }) =>
      shortTask(await call("POST", `/api/tasks/${taskId}/move-plan`, { body })),
  );

  tool(
    "plan_tasks",
    "Move several tasks to the end of a sprint, in the given order, or to the backlog with `sprintId: null`. Their subtasks follow.",
    WRITE,
    { projectId: id, ...bulkMovePlanBody.shape },
    async ({ projectId, ...body }) => {
      const moved = await call<TaskDto[]>(
        "POST",
        `/api/projects/${projectId}/tasks/bulk-move-plan`,
        { body },
      );
      return { moved: moved.length };
    },
  );

  tool(
    "add_comment",
    "Comment on a task.",
    WRITE,
    { taskId: id, ...commentBody.shape },
    ({ taskId, ...body }) => call("POST", `/api/tasks/${taskId}/comments`, { body }),
  );

  tool(
    "create_sprint",
    "Create a planned sprint. Name and dates are proposed when omitted.",
    WRITE,
    { projectId: id, ...createSprintBody.shape },
    ({ projectId, ...body }) => call("POST", `/api/projects/${projectId}/sprints`, { body }),
  );

  tool(
    "start_sprint",
    "Start a planned sprint. A project has one active sprint at most.",
    WRITE,
    { sprintId: id, ...startSprintBody.shape },
    ({ sprintId, ...body }) => call("POST", `/api/sprints/${sprintId}/start`, { body }),
  );

  tool(
    "close_sprint",
    "Close the active sprint for good. Its unfinished tasks go to `destination`: the backlog, another planned sprint, or a new sprint created for them.",
    OVERWRITE,
    { sprintId: id, ...closeSprintBody.shape },
    ({ sprintId, ...body }) => call("POST", `/api/sprints/${sprintId}/close`, { body }),
  );

  return server;
}
