# Notifications Implementation Plan (lot B)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** be told what concerns me, in the app and in one grouped e-mail, without ever learning anything from a project I cannot see.

**Architecture:** a notification is a row written in the transaction of the write that causes it. Access is checked again on every read and before every e-mail. An in-process worker turns pending rows into one digest per person; the queue is the table itself.

**Tech Stack:** PostgreSQL 17, Drizzle, Fastify 5, React 19, TanStack Query 5 and Router, nodemailer 10. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-24-recherche-notifications-design.md`, « Lot B » (binding authority). Replaces the lot B section of `2026-12-24-07-recherche-notifications.md`.

**Reviews:** read twice against the code, by GPT-6.3 Astra and Fable 5.2, then by both and Opus 5.6. Confirmed findings are included.

## Global Constraints

- Out of reach is 404 or absent from the list, never 403; single error body `{ error: { code, message } }`.
- Stored timestamps are compared in SQL (`now()`), never against a JS `Date`: columns are `timestamp` without time zone. Tests age rows in SQL.
- Lock order: workspace, projects by `id`, task, users by `id`, other writes, then the notification insert, last. A foreign key also takes `FOR KEY SHARE` on the row it references, which the `FOR UPDATE` of `updateAdminUser` blocks: a write that notifies locks its users before its first insert or update.
- i18next, same keys in `fr-FR` and `en-US`; no em dash in French copy. Every new screen works at 390 px, light and dark, by keyboard.
- `pnpm db:generate` after a schema change, `pnpm api:types` after a route change.
- Env, all optional: `NOTIFICATION_DIGEST_MINUTES=15` (1..720), `NOTIFICATION_MAX_PER_HOUR=4` (1..60), `NOTIFICATION_MAIL_PER_MINUTE=30` (1..600), integers; anything else stops the start.

## Review Focus

1. Nobody lists, counts, marks or is mailed anything from a project they cannot see, including after access is withdrawn or the task moves (T1, T3).
2. An action rolled back leaves no notification; a slow or failing SMTP server never delays or fails a request (T1, T3).
3. Row locks follow the order above, account deactivation and invitations included. Cascades and the purge are the accepted exception, see T1.
4. Nothing is marked read before it was shown (T1, T2).
5. A digest interrupted at any point is sent again: a duplicate is possible, a loss is not, within 24 h. One bad address blocks nobody, one silent server or database blocks no pass for good (T3).
6. Polling the bell never keeps a session alive (T1, T2). The login redirect never leaves the site (T2).

## Task 1: notifications written and read (API)

**Files:** create `packages/db/src/schema/notification.ts` (both tables) and one migration; create `apps/api/src/notifications/{notify,service,routes}.ts`; modify `packages/db/src/schema/index.ts`, `apps/api/src/app.ts`, `http/access.ts`, `tasks/service.ts`, `tasks/routes.ts`, `comments/service.ts`, `comments/routes.ts`, `sprints/service.ts`, `sprints/routes.ts`, `invitations/service.ts` (`joinWorkspace`), `config.ts`, `.env.example`, `testing/context.ts`, `openapi-dump.ts`; tests beside each, plus `tasks/scope.test.ts` and `http/visible-projects.test.ts`.

**Configuration** (here so that T2 and T3 can run side by side)
- The three variables. `testing/context.ts` and `openapi-dump.ts` build their config with `loadConfig`, so defaults live in one place; the dump's `AUTH_SECRET` must reach 32 characters.

**Schema**
- `notification`: `id` bigint identity, primary key and only order; `user_id`, `type` (`assigned`, `commented`, `status_changed`, `sprint_started`, `sprint_closed`), `actor_id`, `project_id`, `task_id?`, `sprint_id?`, `comment_id?`, `data jsonb` (`{ from, to }` status names, else `{}`), `created_at`, `read_at?`, `emailed_at?`. Every reference except `actor_id` cascades. Check: exactly one of `task_id`, `sprint_id`.
- Indexes: (`user_id`, `id desc`); `created_at` (worker and 90-day purge); `task_id`, `comment_id` (cascades). Not `project_id` nor `sprint_id`: deleting a project is rare, and a sprint that has notifications cannot be deleted alone.
- `project_id` is the project of the event and never changes. Deleting that project removes the notification, even if the task has moved since.
- `notification_settings`: `user_id` primary key (cascade), `email` default true, `muted_types text[]`, `muted_workspaces text[]` default empty, `last_sent_at?`, `attempts` default 0, `next_attempt_at?`. No row means everything on. T2 writes the first three, T3 the last three.

**Writing**
- `memberProjects(userId)` takes a value today. Given a column of `user` or `workspace_member`, its inner `from` hides the outer table and the condition compares a column with itself: true for everyone. Fix it at the source: alias the inner tables of `isSuperAdmin` and `memberProjects` (`user`, `workspace_member`, `workspace_member_project`) and accept a column as well as a value. In raw `sql`, the alias alone prints `from "su"`, a missing table: write `from ${schema.user} ${su}`. `project` stays the outer table on purpose.
- `lockRecipients(tx, { actorId, projectId, candidates })` with `candidates: string[] | "members"`, returns the ids to notify. It locks the actor and the candidates in one statement on `user` alone (members through a subquery), `order by id for key share`, then selects those who are not the actor, not disabled (read under the lock) and satisfy `memberProjects`.
- Where: exactly where `assertAssignable` stands today in `createTask`, `createSubtask` and `updateTask`, just before it, so error priorities do not change. In the creations only with an assignee; in `updateTask` only when `assigneeId` really changes to someone. `assertAssignable` itself still runs whenever an `assigneeId` is given: a deactivation that wins gives the existing 400 and writes nothing. Elsewhere, after the existing checks and before the first write: before `placeRank` in `moveTaskBoard` (it may rewrite ranks), only when the column changes; before the comment insert; before the update in `startSprint`; before the snapshot insert in `closeSprint`.
- `notify(tx, event, recipients)`: the last write of its transaction; nothing for an empty list. It takes one global `pg_advisory_xact_lock` in a first statement, then inserts. Ids are thus committed in order: whoever sees one has every smaller one. Without it, a smaller id committed after the list was read would be marked read unseen. Tried on the dev PostgreSQL: the second writer waits.
- `startSprint` gets the actor, a transaction and `lockProjects`. The `try/catch` goes around the transaction: `Another sprint is already active` stays a 409.
- `createComment` locks the task `update` instead of `share`: two first comments at once would otherwise each miss the other's author. In `scope.test.ts`, « two comments of one project » holds another task.
- `joinWorkspace` reads its projects `order by id for key share` before inserting the member. Today it locks the user, then the projects: with a sprint start and a deactivation, that closes a cycle of three.
- Candidates: `assigned` the new assignee; `commented` author, assignee and previous commenters; `status_changed` author and assignee; sprint events `"members"`.

**Reading**
- `readableNotifications(userId)`, one condition shared by list, count, marking, `unreadUpTo`, `unread` and T3: `project_id` in the ids of `project` where `memberProjects(userId)`, and for a task its current project in the same set. Written as `in (select …)`.
- Projects archived since stay readable: the events did happen, and their pages still open.
- `GET /api/notifications?before=<id>` → `{ items, nextBefore }`, 30 per page. Item: `{ id, type, createdAt, read, actor: { name: string | null, isSuperAdmin }, workspaceId, workspaceName, projectId, projectName, task: { id, key, title, projectId } | null, sprint: { id, name } | null, data }`. `task.projectId` is the current project, `projectId` the one of the event: links to a task use the former. `actor.name` is null when the actor is no longer a real member of that workspace; e-mail addresses never appear.
- `GET /api/notifications/unread-count` → `{ count }`, counting stops at 100.
- What the task page shows says what it may mark. Both `GET` of a task detail gain `unreadUpTo: number | null`, the caller's newest unread notification of that task, comments excluded, read **before** the task itself: every change it names is then in the answer. Each comment of `GET …/comments` gains `unread: boolean`.
- `POST /api/notifications/read`, exactly one of `{ id }`, `{ upTo }`, `{ taskId, upTo }` (that task's, comments excluded), `{ taskId, commentIds }` (1..1,000) → 204. Unknown ids and other people's are ignored. Rows are locked `order by id for update` before the update by one function that T3 reuses.
- The three notification routes use `requireSessionNoRefresh`: marking is automatic too.
- Accepted limit: access given back while the bell is open makes older notifications readable; « mark all », in the minute before the list is read again, marks them without having shown them.
- Accepted limit: a cascade or the purge takes rows in no set order. Against a mark at the same instant, PostgreSQL may cancel one of the two: a failed mark or deletion to do again, or a digest sent twice.

- [ ] Failing table-driven tests: each event and its recipients; an author who is also the assignee gets one; own action none; same assignee again none; unassigning none; a card dropped in its own column none; column deletion, sprint carry-over, comment edit and project move none; disabled, limited, removed member and outside super-admin none; an ordinary limited member stays excluded, sprint events included, while the actor is super-admin and another member has access to every project (the shadowing trap). `visible-projects.test.ts` gains the column form of `memberProjects`.
- [ ] Failing tests, reading: a rolled-back write leaves none; deleting the comment, task or project removes them, and a sprint too (deleted in SQL, the API refuses it); access withdrawn hides them from list and count; a task moved between a visible and a hidden project is hidden both ways; `task.projectId` after a move between two visible projects; another user's id is not marked; `upTo` leaves later ones unread; `unreadUpTo` and `unread` for the caller only, and null or false for events of a hidden project once the task has moved to a visible one; a comment not listed stays unread; pages neither skip nor repeat; none of the three routes extends the session; an actor who left the workspace is unnamed.
- [ ] Concurrency, real connections with `holdTx` and `waitsForLock`, no sleeps: assigning while an admin disables the assignee, both orders, on creation and update (400 and nothing written, or assigned and notified); two first comments on one task (the second notifies the first author); two writes notifying one person, the first held open: the second waits, and marking everything shown never covers an unseen one; accepting an invitation while its project is held (it waits without having locked the account); closing a sprint while a member comments; a super-admin commenting while another disables a recipient; starting a sprint twice at once.
- [ ] Kept as they are: 400 for an assignee without access before 409 for a closed sprint; the current assignee sent again is still checked for access.
- [ ] Config bounds. Implement, migrate, `pnpm api:types`.

## Task 2: bell, preferences and return after sign-in (preferences API and web)

**Files:** create `apps/api/src/notifications/settings.ts`, `apps/web/src/api/queries/notifications.ts`, `apps/web/src/features/notifications/{bell,notification-item,settings-page,use-read-task-notifications}.tsx`, `apps/web/src/features/auth/redirect-target.ts`; modify `notifications/routes.ts`, `top-bar.tsx`, `user-menu.tsx`, `router.tsx`, `login-page.tsx`, `accept-invitation-page.tsx`, `project-layout.tsx`, `backlog-page.tsx`, `activity-tabs.tsx`, `use-live-project.ts` and its test, `test/setup.ts` (default handlers: every signed-in screen now reads the count), both i18n files; tests beside each.

**Interfaces**
- `GET /api/me/notification-settings` → `{ email, types: Record<Type, boolean>, workspaces: { id, name, enabled }[] }`, real memberships only. `PUT` takes `{ email, mutedTypes, mutedWorkspaces }`; an unknown type or a workspace the caller does not belong to is 400. Muted workspaces left since are dropped by the next save.
- Query keys `["notifications", "count"]` and `["notifications", "list"]`. Both are read every 60 s (TanStack Query pauses in a hidden tab), on return to the tab and after a mark; the list only while the panel is open.
- `use-live-project.ts`: every signal also invalidates `["notifications"]`, and so does `onRevoked`.
- Existing defect, fixed here: a signal that arrives during the **first** load of a query is lost, TanStack Query keeps the read in flight when there is no data yet. Matching queries in that state are read once more when it ends.
- Bell: popover, 30 items, « Voir plus », link to the preferences. Links: task → `/p/${task.projectId}/backlog?taskId=`; started sprint → board; closed sprint → `/p/$projectId/backlog?sprintId=`. `sprintId` joins the `validateSearch` of `projectRoute`. The closed list and that recap open whenever `sprintId` changes, also when the backlog is already on screen.
- `project-layout.tsx`: a task whose cached project differs is « gone » only once its read has ended; nothing is shown meanwhile. Otherwise the cache of the old project closes a moved task at once.
- `useReadTaskNotifications(taskId)`, called by `ActivityTabs`: while the tab is visible, posts `{ taskId, upTo: unreadUpTo }` for the task shown, and the `unread` comments shown (1,000 per read), not those behind the history tab. It follows these two values and the visibility only, never the bell's count. A mark invalidates `["notifications"]` only, so it cannot call itself. Data that failed to load marks nothing.
- Sign-in: the guard sends `redirect` = current path with its search, omitted for `/`. `redirectTarget(value)` parses `new URL(value, location.origin)` and returns its `pathname + search` only if the value starts with `/`, the origin is the same, and the **parsed** path starts with a single `/` and is not `/login`; otherwise home. The checks bear on what is returned: `/x/..//host` keeps the origin but parses to `//host`. Followed with `navigate({ href })`: `to` does not split the search. A deliberate sign-out carries no redirect.
- Existing defect, fixed here: the invitation page keeps the previous account's cache. `resetQueries()` without a filter on signing out, and in `onSignedIn` before accepting (an acceptance that fails must not keep it); `removeQueries()` after a successful acceptance. Not `removeQueries()` on signing out: the page would keep showing the old account.

- [ ] Failing tests, preferences API: defaults without a row; round trip; foreign workspace 400; the worker's columns are left alone; a workspace joined later is on.
- [ ] Failing tests, bell: count, « 99+ », accessible name with the count; list, more, empty, error; a click marks read and navigates; mark all sends the newest `id` shown; refreshed by each kind of live signal; access withdrawn with the panel open and nothing unread empties it, on the project page and elsewhere; link to the preferences; unnamed actors read as in the task history; cleared on sign-out.
- [ ] Failing tests, destinations: a moved task whose old project is cached opens; the recap opens on arrival and from the backlog already shown.
- [ ] Failing tests, task panel: an assignment and a comment arriving; count unchanged or at 100; the bell knows before the task does, and the task's read fails: nothing marked; history tab; hidden tab then visible again; no request when nothing shown is unread; one request per change, no loop.
- [ ] Failing tests, live: a comment signalled during the first load of the comments appears.
- [ ] Failing tests, sign-in: a guarded page comes back with its search; `//host`, `https://…`, `/\host`, `javascript:…`, `/x/..//host`, `/login` and `/a/../login` lead home; the `reset` message still shows.
- [ ] Failing tests, invitation page: previous account's data gone after signing out, after accepting, and after signing in when the acceptance is refused, with its error shown.
- [ ] Failing tests, preferences page: each switch saved, a failed save restored and said.

## Task 3: grouped e-mails (API)

**Files:** create `apps/api/src/notifications/digest.ts`; modify `mailer.ts`, `mails.ts`, `server.ts`; tests beside each.

**Interfaces**
- `SmtpMailer.send` passes `signal: AbortSignal.timeout(60_000)` for every e-mail. Checked against nodemailer 10.6.7 with a silent server and one that drips bytes: the send rejects and the connection closes at the deadline. The deadline is a constructor option, for tests.
- `digestMail(locale, input): MailContent`: grouped by project, who, what, key, title and link; no comment text; 50 lines, then the rest counted; the subject names no task; link to the preferences. Links are built from `APP_URL` with the bell's destinations, every name escaped.
- `runDigests({ databaseUrl, mailer, config, log }): Promise<void>` is one pass. `server.ts`, never `buildApp`, runs it again 30 s after the previous one ended, whether it failed or not. No shutdown handler: a stop during a send leaves the digest pending, the duplicate the spec accepts.
- Each pass opens its own connection, with 10 s for connecting and for every query (`connectionTimeoutMillis`, `query_timeout`). `pg_try_advisory_lock`, reads, marks and purge all go through it, so a lost lock also stops the work. If another instance holds the lock, the pass does nothing. The connection is always destroyed at the end, never unlocked: closing it frees the lock, and a silent one cannot hang the end. It has an `error` listener: its loss ends the pass, not the process.
- Pending, one SQL condition: `emailed_at` and `read_at` null, younger than 24 h, `readableNotifications`, type and workspace not muted, e-mail on, account active. Due: oldest pending at least N minutes old, last e-mail at least `max(N, 60 / NOTIFICATION_MAX_PER_HOUR)` minutes ago, `next_attempt_at` passed. Oldest first.
- For each due person, after the spacing wait of `60 000 / NOTIFICATION_MAIL_PER_MINUTE` ms (before the first one too, so a handover keeps the rate): in one transaction, lock the settings row (created if missing), read again that the person is due and what is pending, and write the attempt; send **outside any transaction**; then in one transaction mark exactly the rows sent (T1's ordered lock), set `last_sent_at` and reset `attempts`.
- The attempt is written **before** the send, with `last_sent_at` at the latest end of that send (one minute later): a database that no longer writes sends nothing, and a send whose mark failed respects the delay between two e-mails.
- Failure: `attempts + 1`, next try, counted from the end of the send, after `min(2^(attempts - 1), 60)` minutes, that is 1, 2, 4… `last_sent_at` goes back to its previous value only if the message surely did not leave (refused, or server never reached); otherwise the server may have accepted it, and the delay between two e-mails applies. Back to the first step when `next_attempt_at` passed more than 24 h ago: that outage is over. The pass goes on only if this recipient or this message was refused (`EENVELOPE` at `RCPT TO`, `EMESSAGE`); anything else, `EABORT` and `EAUTH` included, ends it. The person who failed waits, so the next pass starts with somebody else. Logs carry the user id and the error code only: nodemailer's messages contain addresses.
- The pass ends by deleting notifications older than 90 days, also when a send ended it early.
- Accepted limit: if the connection drops or a mark times out after a send, the digest goes again, after the delay between two e-mails at least. What is read or turned off once the attempt is written, during the send, still goes out.

- [ ] Failing tests, all from an account without a settings row unless the case needs one: one e-mail for many events; nothing before N; read, muted type, muted workspace, e-mail off, withdrawn access and disabled account not sent; a notification arriving during the send waits for the next one; delay between two e-mails; hourly cap with N = 1; spacing; access withdrawn while the queue waits, with a super-admin in the database; the link of a moved task; older than 24 h never sent; purge at 90 days, read or not.
- [ ] Failing tests, failures: backoff, recovery and an old backoff forgotten; one refused address does not block the others; `ECONNECTION`, `EABORT`, `EAUTH` and a refused sender end the pass, and the next one starts with somebody else; two workers send one e-mail between them; a connection killed during a blocked send starts no further send; a database silent while reading or marking ends the pass, and the next one works.
- [ ] Failing tests, SMTP: a local server that stays silent, and one that drips bytes, both cut at a shortened deadline.
- [ ] Failing tests, content: both languages, default for an account without one, escaped names and titles, no comment text, unnamed outside actor, 51 events; logs without address or title.

## Order

T1 first and alone. Then T2 and T3 side by side: their files are disjoint, and `notifications/routes.ts` belongs to T2. Each task is reviewed and committed before the next join.

## Verification

- [ ] `pnpm -r test`, typecheck, lint.
- [ ] Whole-branch review by Fable 5.2 and GPT-6.2 Sol, findings settled, corrections re-read.
- [ ] `pg_dump` then `pg_restore --exit-on-error` of a migrated database with notifications.
- [ ] Browser, two accounts and Mailpit, on a copy of the dev database: each event, bell, automatic reading, preferences, digest in fr and en, link opened while signed out, SMTP stopped then restarted; light and dark, 1365 and 390 px. Report `docs/e2e/2026-12-27-notifications.md`.
- [ ] Mutation testing on new files and changed lines (API 90 %, web 80 %).
- [ ] Push proposed to Thomas.
