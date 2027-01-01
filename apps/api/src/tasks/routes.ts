import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { purgeStorageGarbage } from "../attachments/garbage";
import { fieldValue } from "../fields/routes";
import { requireProject } from "../http/access";
import { trackProject } from "../live/tracking";
import { relationDto } from "../relations/routes";
import { DEFAULT_SEARCH_LIMIT, MAX_SEARCH_LIMIT, searchTasks } from "./search";
import {
  bulkMoveTasksPlan,
  createSubtask,
  createTask,
  deleteTask,
  getTaskDetail,
  getTaskDetailByNumber,
  moveTaskBoard,
  moveTaskPlan,
  moveTaskToProject,
  updateTask,
} from "./service";

const projectParams = z.object({ projectId: z.string() });
const taskParams = z.object({ taskId: z.string() });
const priority = z.enum(["none", "low", "medium", "high", "urgent"]);
const date = z.iso.date();

export const taskDto = z.object({
  id: z.string(),
  projectId: z.string(),
  key: z.string(),
  number: z.number().int(),
  title: z.string(),
  description: z.string().nullable(),
  descriptionVersion: z.number().int(),
  columnId: z.string(),
  priority,
  assigneeId: z.string().nullable(),
  authorId: z.string(),
  sprintId: z.string().nullable(),
  parentId: z.string().nullable(),
  planRank: z.string(),
  boardRank: z.string(),
  startDate: z.string().nullable(),
  dueDate: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const taskRef = z.object({ id: z.string(), key: z.string(), title: z.string() });

/** Réponse de `GET /api/tasks/:taskId` : la tâche avec sa parente et ses sous-tâches. */
export const taskDetailDto = taskDto.extend({
  parent: taskRef.nullable(),
  subtasks: z.array(taskDto.extend({ done: z.boolean() })),
  labelIds: z.array(z.string()),
  relations: z.array(relationDto),
  fieldValues: z.record(z.string(), fieldValue),
  unreadUpTo: z.number().int().nullable(),
});

export const createTaskBody = z.object({
  title: z.string().trim().min(1),
  description: z.string().nullish(),
  priority: priority.optional(),
  assigneeId: z.string().nullish(),
  sprintId: z.string().nullish(),
});
export const updateTaskBody = z
  .object({
    title: z.string().trim().min(1).optional(),
    description: z.string().nullable().optional(),
    descriptionVersion: z.number().int().min(1).optional(),
    priority: priority.optional(),
    startDate: date.nullable().optional(),
    dueDate: date.nullable().optional(),
    assigneeId: z.string().nullable().optional(),
  })
  .refine((b) => b.description === undefined || b.descriptionVersion !== undefined, {
    message: "descriptionVersion is required with description",
    path: ["descriptionVersion"],
  });
const neighbours = {
  beforeTaskId: z.string().optional(),
  afterTaskId: z.string().optional(),
};
export const movePlanBody = z.object({ sprintId: z.string().nullable(), ...neighbours });
export const moveBoardBody = z.object({ columnId: z.string(), ...neighbours });
export const bulkMovePlanBody = z.object({
  taskIds: z.array(z.string()).min(1).max(500),
  sprintId: z.string().nullable(),
});

export async function taskRoutes(root: FastifyInstance) {
  const app = root.withTypeProvider<ZodTypeProvider>();

  // Les permissions dépendant du corps ou de l'auteur sont tranchées par le service.
  app.post(
    "/api/projects/:projectId/tasks",
    {
      preHandler: requireProject(),
      schema: {
        summary: "Create a task, in the backlog or in a sprint",
        params: projectParams,
        body: createTaskBody,
        response: { 201: taskDto },
      },
    },
    async (request, reply) =>
      reply
        .status(201)
        .send(await createTask(app.deps.db, request.membership, request.project, request.body)),
  );

  // Sélecteur de tâches (relations) : visible par tout membre qui voit le projet.
  app.get(
    "/api/projects/:projectId/tasks/search",
    {
      preHandler: requireProject(),
      schema: {
        summary: "Search the tasks of a project by key or title",
        params: projectParams,
        querystring: z.object({
          q: z.string().max(100).default(""),
          limit: z.coerce.number().int().min(1).max(MAX_SEARCH_LIMIT).default(DEFAULT_SEARCH_LIMIT),
        }),
        response: {
          200: z.array(
            z.object({
              id: z.string(),
              key: z.string(),
              title: z.string(),
              done: z.boolean(),
              parentId: z.string().nullable(),
            }),
          ),
        },
      },
    },
    async (request) =>
      searchTasks(app.deps.db, request.project.id, request.query.q, request.query.limit),
  );

  app.get(
    "/api/projects/:projectId/tasks/by-number/:number",
    {
      preHandler: requireProject(),
      schema: {
        summary: "Get a task by its number in the project",
        params: projectParams.extend({ number: z.coerce.number().int().min(1) }),
        response: { 200: taskDetailDto },
      },
    },
    async (request) =>
      getTaskDetailByNumber(
        app.deps.db,
        request.membership,
        request.project.id,
        request.params.number,
      ),
  );

  app.get(
    "/api/tasks/:taskId",
    {
      preHandler: requireProject(),
      schema: {
        summary: "Get a task with its subtasks, labels, relations and field values",
        params: taskParams,
        response: { 200: taskDetailDto },
      },
    },
    async (request) => getTaskDetail(app.deps.db, request.membership, request.params.taskId),
  );

  app.post(
    "/api/tasks/:taskId/subtasks",
    {
      preHandler: requireProject(),
      schema: {
        summary: "Add a subtask to a task",
        params: taskParams,
        body: z.object({ title: z.string().trim().min(1), assigneeId: z.string().nullish() }),
        response: { 201: taskDto },
      },
    },
    async (request, reply) =>
      reply
        .status(201)
        .send(
          await createSubtask(app.deps.db, request.membership, request.params.taskId, request.body),
        ),
  );

  app.patch(
    "/api/tasks/:taskId",
    {
      preHandler: requireProject(),
      schema: {
        summary: "Change the content of a task: title, description, priority, dates or assignee",
        params: taskParams,
        body: updateTaskBody,
        response: { 200: taskDto },
      },
    },
    async (request) => {
      const { descriptionVersion, ...input } = request.body;
      return updateTask(app.deps.db, request.membership, request.params.taskId, {
        ...input,
        expectedDescriptionVersion: descriptionVersion,
      });
    },
  );

  app.delete(
    "/api/tasks/:taskId",
    {
      preHandler: requireProject(),
      schema: { summary: "Delete a task and its subtasks", params: taskParams },
    },
    async (request, reply) => {
      await deleteTask(app.deps.db, request.membership, request.params.taskId);
      await purgeStorageGarbage(app.deps.db, app.deps.storage, request.log);
      return reply.status(204).send();
    },
  );

  app.post(
    "/api/tasks/:taskId/move-project",
    {
      preHandler: requireProject(),
      schema: {
        summary: "Move a task to another project of the workspace",
        params: taskParams,
        body: z.object({ projectId: z.string() }),
        response: { 200: taskDto },
      },
    },
    async (request) => {
      // Le projet de destination est touché lui aussi (même espace : le service refuse le reste).
      await trackProject(request, app.deps.db, {
        id: request.body.projectId,
        workspaceId: request.project.workspaceId,
      });
      return moveTaskToProject(
        app.deps.db,
        request.membership,
        request.params.taskId,
        request.body.projectId,
      );
    },
  );

  app.post(
    "/api/tasks/:taskId/move-plan",
    {
      preHandler: requireProject(),
      schema: {
        summary: "Move a task in the backlog view: sprint, order or both",
        params: taskParams,
        body: movePlanBody,
        response: { 200: taskDto },
      },
    },
    async (request) =>
      moveTaskPlan(app.deps.db, request.membership, request.params.taskId, request.body),
  );

  app.post(
    "/api/tasks/:taskId/move-board",
    {
      preHandler: requireProject(),
      schema: {
        summary: "Move a task on the board: status, order or both",
        params: taskParams,
        body: moveBoardBody,
        response: { 200: taskDto },
      },
    },
    async (request) =>
      moveTaskBoard(app.deps.db, request.membership, request.params.taskId, request.body),
  );

  app.post(
    "/api/projects/:projectId/tasks/bulk-move-plan",
    {
      preHandler: requireProject(),
      schema: {
        summary: "Move several tasks to a sprint or to the backlog",
        params: projectParams,
        body: bulkMovePlanBody,
        response: { 200: z.array(taskDto) },
      },
    },
    async (request) =>
      bulkMoveTasksPlan(app.deps.db, request.membership, request.project.id, request.body),
  );
}
