# Recherche, filtres et notifications Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** find any visible task in a few letters, see everything assigned to me, filter every project view, and be told what concerns me in the app and in one grouped e-mail.

**Architecture:** search is one access-filtered SQL query over a trigram index. Filters are a pure function in the web app over data the views already hold; only saved filters reach the API. Notifications are rows written in the transaction of the write that causes them; access is checked again on every read; an in-process worker turns pending rows into one digest per person.

**Tech Stack:** PostgreSQL 17 (`pg_trgm`, `unaccent`), Drizzle, Fastify 5, React 19, TanStack Query 5, nodemailer. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-24-recherche-notifications-design.md` (binding authority)

## Global Constraints

- Out of reach is 404 or absent from the list, never 403; single error body `{ error: { code, message } }`.
- Time comparisons between stored timestamps happen in SQL (`now()`), never against a JS `Date`: columns are `timestamp` without time zone. Tests age rows in SQL.
- Lock order: project, then task, then users (`FOR KEY SHARE`, actor and recipients together, ordered by `id`), then writes. Foreign keys lock too: an insert that references a project or a user takes `FOR KEY SHARE` on it, which `FOR UPDATE` blocks. No write that notifies may insert or update before its users are locked.
- i18next, same keys in `fr-FR` and `en-US`; no em dash in French copy. Every new page works at 390 px, light and dark, by keyboard.
- `pnpm db:generate` after a schema change, `pnpm api:types` after a route change.
- Env: `NOTIFICATION_DIGEST_MINUTES=15` (1..720), `NOTIFICATION_MAX_PER_HOUR=4` (1..60), `NOTIFICATION_MAIL_PER_MINUTE=30` (1..600), integers; anything else stops the start.
- Each lot ends with its own whole-branch review, browser check and merge.

## Review Focus

1. A limited member never finds, counts, reads or is mailed anything from a project they cannot see, including after access is withdrawn (T1, T5, T7).
2. An action rolled back leaves no notification; a slow or failing SMTP server never delays or fails a request (T5, T7).
3. Search text with `%`, `_`, `\`, only spaces, or 100 characters behaves as plain text (T1).
4. A saved filter whose label, member or field was deleted still loads, and can be fixed (T3, T4).
5. A digest interrupted at any point is sent again (a duplicate is possible, a loss is not, within 24 h), and one bad address does not block the others (T7).
6. No write lands in a task that left the member's scope while the request waited for a lock (T0), and no pair of writes deadlocks (T0, T5).

## Lot A: search, my tasks, filters

### Task 0: task writes bound to the project they were allowed on (API)

Existing gap: access is checked before the transaction, then the task is locked without its project. A task moved in between is written to in a project the member may not see.

**Files:** modify `apps/api/src/tasks/locks.ts`, `tasks/service.ts` (`updateTask`), `comments/service.ts` (create, update, delete), `labels/service.ts` (task labels), `fields/service.ts` (task values); tests beside each.

**Interfaces:** `lockTaskInScope(tx, m, taskId, strength: "share" | "update")`: `FOR KEY SHARE` on the task's project, then the task lock, then re-reads the task's project: 404 if the member cannot see it, 409 if it changed to another visible one (as `lockTaskProjects`). `KEY SHARE` keeps comments of one project concurrent, and orders them with `lockProjects`.

- [ ] Failing tests, two real connections, second one held on a lock (no sleeps: wait on `pg_locks`): each write above while the task moves to a hidden project gets 404 and writes nothing; while a sprint closes or a card moves, both succeed.
- [ ] Implement.

### Task 1: workspace search and my tasks (API)

**Files:** one custom migration in `packages/db/migrations` (extensions, function, index); modify `packages/db/src/schema/project.ts` (index on `task.assigneeId`); create `apps/api/src/search/routes.ts`, `apps/api/src/search/service.ts`; modify `apps/api/src/http/access.ts`, `apps/api/src/app.ts`; tests beside each.

**Interfaces:**
- SQL `search_text(text) returns text`, immutable, strict: drops Markdown link targets (`\]\([^)]*\)` becomes `]`), then `public.unaccent('public.unaccent'::regdictionary, …)`, then `lower`; schema-qualified because `pg_restore` empties `search_path`. The indexed expression is one exported SQL fragment, used by the query too. GIN trigram index on `search_text(title || ' ' || coalesce(description, ''))`.
- Table `search_word(word primary key)`, GIN trigram index: the distinct words of 4 to 40 characters of `search_text` of every title and description. Filled by a `constraint trigger … deferrable initially deferred` on `task` (insert, update of `title` or `description`) and backfilled by the migration; only missing words are inserted, sorted, `on conflict do nothing`. Deferred, it runs at commit: a new word is really the last lock, after the foreign keys of the activity rows. A future transaction writing several tasks must insert its words in one sorted statement, or accept a retry. Words are never removed (`shortcut:` comment).
- SQL `search_words(text) returns text[]`, immutable, strict: the same distinct words, split on `[^a-z0-9]+` (not `\w`, which depends on the locale); it calls `public.search_text`, qualified for `pg_restore`. GIN index on `search_words(title || ' ' || coalesce(description, ''))`; the trigger uses the same function.
- A searched word matches as a substring of title or description or, from 4 letters, when the task's `search_words` overlaps the lexicon words with `word % searched` (`similarity` ≥ 0.5, `set local pg_trgm.similarity_threshold` in the query's transaction). No cap on those words and whole-word overlap, so a word present only in tasks the member cannot see never changes the results. Order: exact key, all words exact in the title, all words exact, then the rest; `updatedAt` desc, `id` within each.
- In `http/access.ts`, two SQL conditions on `project`, reproducing `loadMembership` + `canSeeProject`: `visibleProjects(userId)` (what the user may read; every project for a super-admin, member or not) and `memberProjects(userId)` (visible **and** the user has a `workspace_member` row). T1 search uses the first; my tasks, T5 and T7 the second.
- `GET /api/workspaces/:workspaceId/tasks/search?q=&limit=` (`requireWorkspace`), `q` trimmed 1..100, `limit` 1..50, default 20 → `{ id, key, title, projectId, projectName, done }[]`.
- `GET /api/me/tasks?includeDone=` → `{ id, key, title, projectId, projectName, workspaceId, workspaceName, status, done, priority, dueDate }[]`; without `includeDone`, open tasks only; with it, done ones last, 100 at most, latest change first.

- [ ] Failing tests, search: accents and case; words in any order; word inside a word; a word only in the description; exact key first (`WEB-12`, `web-12`), title before description, then `updatedAt`; Markdown link target ignored; `%`, `_`, `\` literal; spaces only is 400; a number alone also finds that task number; `factures` finds "facture" and `conexion` "connexion", after every exact match; a 3-letter word is never approximated; one exact and one approximate word together; a near word only in the description is found; `devis` does not bring "devient"; a word added by an edit, a new task or a subtask is in the lexicon, a rolled-back one is not; two tasks created at once with the same new words both succeed; identical results before and after adding, in a project the member cannot see, a near word that is a substring of a visible one (`facture` / visible `Préfacturation`, searched `factures`) and 200 near variants; the threshold does not leak to the next query of the connection; archived project excluded; subtasks and closed sprints included; `done` follows subtasks.
- [ ] Failing tests, access: limited member, non-member (404), super-admin outside the workspace (sees all), a project withdrawn between two calls. Table test comparing both SQL conditions with `loadMembership` + `canSeeProject` over: full member, limited member, non-member, super-admin outside, super-admin limited member, demoted super-admin still assigned.
- [ ] Failing tests, my tasks: two workspaces; done excluded, included on request after the open ones, a parent in a done column with an open subtask included; archived project, withdrawn access, removed member excluded; order.
- [ ] Measure the full query once (access filter and order included), on 100 000 tasks in a scratch database of the dev container, dropped afterwards; record it in the report, no test.
- [ ] Implement, migrate, `pnpm api:types`.

### Task 2: palette and my tasks page (web)

**Files:** modify `command-palette.tsx`, `router.tsx`, `app-sidebar.tsx`, `top-bar.tsx`, both i18n files; create `apps/web/src/api/queries/search.ts`, `apps/web/src/features/my-tasks/my-tasks-page.tsx`; tests beside each.

**Interfaces:** consumes T1. Query keys `["workspaces", id, "task-search", q]` and `["me", "tasks"]`. Result → `/p/$projectId/backlog?taskId=`.

- [ ] Failing tests, palette: server results replace the backlog-based list; typing waits 200 ms before a request; results are not filtered again by cmdk, while projects and actions still are; a late answer for an older text is never shown; an error is said, not shown as "no result"; opening a task of another project navigates there; without text no request and no task; outside a workspace page it falls back to `LAST_WORKSPACE_KEY` if still accessible, and names that workspace.
- [ ] Failing tests, page: loading, empty, error, table; "Afficher les terminées" off by default; overdue is written in words; workspace shown only with several; route behind the auth guard; reachable without a workspace.
- [ ] Live signals and task writes refresh `["me", "tasks"]`.

### Task 3: saved filters (API)

**Files:** modify `packages/db/src/schema/content.ts`; create `apps/api/src/filters/routes.ts`, `apps/api/src/filters/service.ts`; tests beside each.

**Interfaces:**
- Table `saved_filter(id, user_id, project_id, name, filter jsonb, created_at)`, both keys cascading, unique on (`user_id`, `project_id`, `lower(name)`).
- `type TaskFilter = { text: string; conditions: Condition[] }`, `type Condition = { field: string; op: "is" | "isNot"; values: string[]; empty?: true }`. `field` is `status`, `assignee`, `priority`, `label`, `sprint`, `startDate`, `dueDate` or `field:<id>`; `empty` adds "no value" (never a string, since a text field may hold any text); dates are `overdue`, `today`, `next7` or `YYYY-MM-DD..YYYY-MM-DD`. At most 20 conditions, 50 values, 200 characters each. References are not checked.
- `GET /api/projects/:projectId/filters`, `PUT /api/projects/:projectId/filters` `{ name, filter }` (creates, or replaces the same name), `DELETE /api/projects/:projectId/filters/:filterId`. They send the usual project signal: one refresh too many is harmless.

- [ ] Failing tests: created, replaced ignoring case, listed by name; another member's filter is neither listed nor deletable (404); limited member 404; readers may save; bounds and malformed bodies 400; the 51st is 409, replacing at 50 works; two concurrent PUTs of one name leave one row.

### Task 4: filters (web)

**Files:** create `apps/web/src/features/filters/match.ts` (pure), `filter-context.tsx`, `filter-bar.tsx`, `condition-editor.tsx`, `saved-filters.tsx`, `apps/web/src/api/queries/filters.ts`; modify `task-filters.tsx`, `backlog-page.tsx`, `board-page.tsx`, `project-layout.tsx`, both i18n files; tests beside each.

**Interfaces:** `matchTask(task: ViewTask, filter: TaskFilter, ctx: { projectKey: string; today: string; fields: FieldDef[] }): boolean`, where the field's type, not the value's shape, picks the comparison; `useTaskFilter(): [TaskFilter, (next: TaskFilter) => void]`, state held by `ProjectLayout`, keyed by project. `filterTasks` and the old `TaskFilter` type go away.

- [ ] Failing table-driven tests of `matchTask`: every field and custom field type, with each operator, `empty`, a text field containing "none" or a date, several values, empty list, unknown id; or within, and between conditions; date boundaries around `today`; accents.
- [ ] Failing tests, interface: a condition is added, edited and removed by keyboard; avatars and the "Assignee is" chip are the same state; the filter follows from backlog to board to list, and resets on another project; hidden selected tasks are not moved (existing rule); drag and drop with hidden neighbours still sends the right ones.
- [ ] Saved filters: save, replacement announced, apply, delete, failed save keeps the filter; a deleted value shows "valeur supprimée".

### Lot A verification

- [ ] `pg_dump` then `pg_restore --exit-on-error` of a migrated database with tasks.
- [ ] Whole-branch review, full suites, typecheck, lint; browser (fr and en, light and dark, 1365 and 390 px); mutation testing on new files and changed lines (API 90 %, web 80 %); report `docs/e2e/2026-12-24-recherche-filtres.md`.

## Lot B: notifications

Moved to `2026-12-27-08-notifications.md`, rewritten from the code of lot A.
