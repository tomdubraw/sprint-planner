# Plan 1 — Socle et cœur sprints

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Livrer une première version utilisable : un super-admin crée un espace, invite des membres, qui créent des projets, planifient des sprints dans le backlog et les exécutent sur un board.

**Architecture:** Monorepo pnpm. API Fastify découpée par domaine ; chaque domaine sépare les routes (validation Zod, HTTP) d'un `service.ts` qui contient les règles métier et reçoit la base en paramètre. Les permissions sont un package pur, partagé par l'API et le front. Le front React consomme un client généré depuis l'OpenAPI de l'API.

**Tech Stack:** Node 26, TypeScript 7, pnpm 12, Fastify 5, fastify-type-provider-zod 7, Zod 4, Drizzle ORM 0.45 + drizzle-kit, PostgreSQL 17, better-auth 1.7, nodemailer, @paralleldrive/cuid2, fractional-indexing 4, React 19, Vite 8, TanStack Router + Query, dnd-kit, i18next + react-i18next, openapi-typescript + openapi-fetch, Vitest 5, Testcontainers (`@testcontainers/postgresql`), Testing Library, Biome, StrykerJS 10.

**Spec:** `docs/superpowers/specs/2026-12-15-sprint-planner-design.md` (découpage global : `docs/superpowers/plans/2026-12-15-00-roadmap.md`)

## Global Constraints

- TDD strict : aucun code de production sans un test qui a échoué d'abord (skill superpowers:test-driven-development).
- Tests d'intégration de l'API sur un vrai PostgreSQL (Testcontainers), jamais de base mockée.
- Les règles métier vivent dans `apps/api/src/<domaine>/service.ts` ; les fichiers de routes ne font que valider, appeler le service et répondre.
- Toute route vérifie : session, appartenance à l'espace, accès au projet, permission. Une ressource hors de portée répond **404** (on ne révèle pas son existence), une action non permise sur une ressource visible répond **403**.
- Corps d'erreur unique : `{ "error": { "code": string, "message": string } }`.
- Identifiants : cuid2 (`text`). E-mails stockés en minuscules.
- Aucune chaîne visible en dur dans le front : tout passe par i18next, catalogues `fr-FR` et `en-US`.
- Un non-admin ne reçoit jamais l'e-mail d'un autre membre dans une réponse d'API.
- Commits conventionnels (`feat:`, `fix:`, `test:`, `chore:`…), un commit par tâche au minimum.
- Avant chaque commit : `pnpm lint`, `pnpm typecheck`, tests du package touché.
- Sur la machine de dev, node et pnpm sont dans `/opt/homebrew/bin` (à mettre dans le `PATH` des shells non interactifs).

## Review Focus

1. **Deux démarrages de sprint simultanés** dans le même projet : un seul réussit, l'autre reçoit 409 (index unique partiel en base, pas seulement un contrôle applicatif). Test dans la tâche 8.
2. **Membre limité qui appelle une tâche ou un sprint d'un projet hors de son accès par son id** : 404 sur toutes les routes par id (`/api/tasks/:id`, `/api/sprints/:id`, `/api/columns/:id`). Test dans les tâches 6, 7 et 8.
3. **Deux créations de tâche simultanées** dans un projet : numéros distincts et consécutifs. Test dans la tâche 7.
4. **Clôture vers une destination invalide** (le sprint lui-même, un sprint clôturé, un sprint d'un autre projet) : 400, et rien n'est modifié. Test dans la tâche 8.
5. **Création de compte sans posséder le lien d'invitation** : connaître l'adresse invitée ne suffit pas. L'inscription publique est désactivée (`POST /api/auth/sign-up/email` refusée même avec une invitation en attente pour cette adresse) ; un compte ne naît que dans l'acceptation, après validation atomique du token. Invitation rejouée ou expirée → 410, session dont l'e-mail diffère → 403, comparaison sans casse. Tests dans les tâches 3 et 5.

---

## Structure des fichiers

```
sprint-planner/
├── package.json                 scripts racine : lint, typecheck, test, dev, db:generate, db:migrate
├── pnpm-workspace.yaml
├── tsconfig.base.json
├── biome.json
├── vitest.config.ts             projects : packages/*, apps/*
├── docker-compose.yml           postgres:17, mailpit (SMTP de dev + interface web)
├── .env.example
├── packages/
│   ├── db/
│   │   ├── drizzle.config.ts
│   │   ├── migrations/
│   │   └── src/
│   │       ├── index.ts         export { createDb, type Db, schema }
│   │       ├── client.ts
│   │       ├── schema/          auth.ts, workspace.ts, project.ts, task.ts, sprint.ts, index.ts
│   │       └── testing/         global-setup.ts (conteneur + base modèle), test-db.ts (clone par fichier)
│   └── permissions/
│       └── src/                 catalog.ts, roles.ts, can.ts, index.ts
└── apps/
    ├── api/
    │   └── src/
    │       ├── app.ts           buildApp(deps)
    │       ├── server.ts        lecture de l'env, listen
    │       ├── errors.ts
    │       ├── config.ts
    │       ├── mailer.ts
    │       ├── http/            auth-hooks.ts (requireSession), access.ts (chargement membre / projet)
    │       ├── auth/            auth.ts (better-auth), routes.ts
    │       ├── admin/           bootstrap-superadmin.ts (script CLI)
    │       ├── workspaces/      routes.ts, service.ts
    │       ├── invitations/     routes.ts, service.ts
    │       ├── projects/        routes.ts, service.ts, columns-service.ts
    │       ├── tasks/           routes.ts, service.ts, ranking.ts
    │       ├── sprints/         routes.ts, service.ts
    │       ├── views/           routes.ts, service.ts (backlog, board, sprint clôturé)
    │       └── testing/         context.ts (app + base + fabriques), factories.ts
    └── web/
        └── src/
            ├── main.tsx, router.tsx
            ├── api/             client.ts, schema.d.ts (généré), queries/*.ts
            ├── i18n/            index.ts, fr-FR.json, en-US.json
            ├── features/        auth/, workspaces/, projects/, backlog/, board/, list/, members/, settings/
            └── test/            setup.ts
```

---

### Task 1: Monorepo, base de données et harnais de test

**Files:**
- Create: `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `biome.json`, `vitest.config.ts`, `docker-compose.yml`, `.env.example`, `.gitignore`
- Create: `packages/db/{package.json,tsconfig.json,drizzle.config.ts}`, `packages/db/src/{index.ts,client.ts}`, `packages/db/src/schema/*.ts`, `packages/db/src/testing/{global-setup.ts,test-db.ts}`
- Test: `packages/db/src/schema.test.ts`

**Interfaces:**
- Produces:
  - `createDb(url: string): Db` (Drizzle + `pg` Pool) ; `type Db` ; `schema` (toutes les tables).
  - `getTestDb(): Promise<{ db: Db; url: string; close(): Promise<void> }>` : clone `CREATE DATABASE … TEMPLATE sp_template` d'une base modèle migrée une fois par `global-setup.ts` (conteneur `postgres:17` via Testcontainers, URL passée par `provide('pgAdminUrl', …)`).
  - Tables (noms SQL) :
    - auth better-auth : `user` (+ `is_super_admin boolean not null default false`), `session`, `account`, `verification` — générées avec `npx @better-auth/cli generate` puis copiées dans `schema/auth.ts`.
    - `workspace(id, name, created_at)`
    - `role(id, workspace_id, key, name, grants jsonb, built_in boolean)` ; unique `(workspace_id, key)`.
    - `workspace_member(id, workspace_id, user_id, role_id, project_access 'all'|'selected', created_at)` ; unique `(workspace_id, user_id)`.
    - `workspace_member_project(member_id, project_id)` ; PK composite.
    - `invitation(id, workspace_id, email, role_id, project_ids jsonb null, token_hash, invited_by, expires_at, accepted_at null, revoked_at null)`.
    - `project(id, workspace_id, key, name, next_task_number int default 1, default_sprint_days int default 14, archived_at null)` ; unique `(workspace_id, key)`.
    - `column(id, project_id, name, is_done boolean, position int)`.
    - `sprint(id, project_id, number, name, goal null, start_date date null, end_date date null, status 'planned'|'active'|'closed', started_at null, closed_at null)` ; unique `(project_id, number)` ; **index unique partiel `(project_id) where status = 'active'`**.
    - `task(id, project_id, number, title, description null, column_id not null, priority 'none'|'low'|'medium'|'high'|'urgent' default 'none', assignee_id null, author_id, sprint_id null, plan_rank text, board_rank text, start_date date null, due_date date null, created_at, updated_at)` ; unique `(project_id, number)`.
    - `sprint_snapshot(sprint_id, task_id, task_number, task_title, column_id, column_name, done boolean)` ; PK `(sprint_id, task_id)`.

- [ ] **Step 1: Write the failing test** — `schema.test.ts`

```ts
it("refuse un second sprint actif dans le même projet", async () => {
  // insère workspace, project, deux sprints planned ; passe le 1er en active
  await expect(setStatus(sprint2, "active")).rejects.toThrow(/unique/i);
});
it("refuse deux tâches avec le même numéro dans un projet", async () => { /* … */ });
it("autorise un sprint actif dans chacun de deux projets", async () => { /* … */ });
```

- [ ] **Step 2: Run it** — `pnpm --filter @sp/db test` → FAIL (tables absentes).
- [ ] **Step 3: Write the schema, generate the migration** — `pnpm db:generate`, puis vérifier que `migrations/0000_*.sql` contient l'index partiel.
- [ ] **Step 4: Run it** — `pnpm --filter @sp/db test` → PASS (3 tests).
- [ ] **Step 5: Commit** — `chore: scaffold monorepo and database schema`

---

### Task 2: Squelette d'API, erreurs et OpenAPI

**Files:**
- Create: `apps/api/{package.json,tsconfig.json}`, `apps/api/src/{app.ts,server.ts,errors.ts,config.ts}`, `apps/api/src/testing/context.ts`
- Test: `apps/api/src/app.test.ts`

**Interfaces:**
- Consumes: `createDb`, `getTestDb` (tâche 1).
- Produces:
  - `class AppError extends Error { constructor(code: ErrorCode, status: 400|401|403|404|409|410, message: string) }` ; `type ErrorCode = "VALIDATION" | "UNAUTHENTICATED" | "FORBIDDEN" | "NOT_FOUND" | "CONFLICT" | "GONE"` ; helpers `notFound(msg)`, `forbidden(msg)`, `conflict(msg)`, `badRequest(msg)`, `gone(msg)`.
  - `buildApp(deps: AppDeps): Promise<FastifyInstance>` avec `type AppDeps = { db: Db; config: Config; mailer: Mailer }` ; installe le type provider Zod, le gestionnaire d'erreurs (AppError → statut + corps standard ; erreur de validation Zod → 400 `VALIDATION`), `@fastify/swagger` sur `/api/openapi.json`, `GET /api/health → { ok: true }`.
  - `createTestContext(): Promise<{ app; db; mailer: MemoryMailer; close() }>` (base clonée, `MemoryMailer` qui garde les messages en mémoire).

- [ ] **Step 1: Failing tests** — `GET /api/health` → 200 `{ ok: true }` ; une route de test qui lève `notFound("x")` → 404 `{ error: { code: "NOT_FOUND", message: "x" } }` ; un corps invalide → 400 `code: "VALIDATION"` ; `GET /api/openapi.json` → 200 avec `openapi` qui commence par `"3."`.
- [ ] **Step 2: Run** — `pnpm --filter @sp/api test app` → FAIL.
- [ ] **Step 3: Implement** `buildApp`, `errors.ts`, `config.ts` (lit `DATABASE_URL`, `APP_URL`, `API_URL`, `SMTP_URL`, `AUTH_SECRET`, valide avec Zod).
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `feat(api): add fastify skeleton with error model and openapi`

---

### Task 3: Authentification par invitation et super-admin

**Files:**
- Create: `apps/api/src/auth/{auth.ts,routes.ts}`, `apps/api/src/http/auth-hooks.ts`, `apps/api/src/mailer.ts`, `apps/api/src/admin/bootstrap-superadmin.ts`, `apps/api/src/testing/factories.ts`
- Test: `apps/api/src/auth/auth.test.ts`

**Interfaces:**
- Produces:
  - `createAuth(db: Db, config: Config)` : better-auth avec adaptateur Drizzle, `emailAndPassword: { enabled: true, disableSignUp: true }` (better-auth 1.7 refuse alors l'inscription par HTTP **et** par `auth.api.signUpEmail`), champ additionnel `isSuperAdmin` avec `input: false` (non modifiable par l'utilisateur).
  - `createCredentialUser(auth, { email, name, password, isSuperAdmin? }): Promise<User>` : seul chemin de création de compte, réservé au code serveur. Passe par `(await auth.$context)` : `password.hash(password)`, `internalAdapter.createUser({ email: email.toLowerCase(), name, emailVerified: true, isSuperAdmin })`, puis `internalAdapter.linkAccount({ userId, providerId: "credential", accountId: userId, password: hash })`. `emailVerified: true` parce que la possession du lien d'invitation prouve la boîte mail.
  - Route catch-all `GET|POST /api/auth/*` (pattern de la doc better-auth pour Fastify).
  - `requireSession` (preHandler) : place `request.user = { id, email, name, isSuperAdmin }` ou lève `UNAUTHENTICATED`.
  - `GET /api/me → { id, email, name, image, isSuperAdmin }`.
  - `interface Mailer { send(msg: { to: string; subject: string; html: string; text: string }): Promise<void> }` ; `SmtpMailer` (nodemailer, `SMTP_URL`) ; `MemoryMailer` (tests, propriété `sent`).
  - Script `pnpm --filter @sp/api bootstrap-superadmin --email <e> --name <n>` (mot de passe lu dans `SUPERADMIN_PASSWORD` ou sur l'entrée standard) : crée l'utilisateur super-admin via `createCredentialUser`.
  - Fabriques de test : `createUser(ctx, { email, name?, superAdmin? }): Promise<User>` (via `createCredentialUser`, mot de passe `"password-123"`), `signIn(ctx.app, email): Promise<string>` (renvoie l'en-tête `cookie`).

- [ ] **Step 1: Failing tests**
  - `POST /api/auth/sign-up/email` sans invitation → 400 `EMAIL_PASSWORD_SIGN_UP_DISABLED` et aucun utilisateur créé.
  - **Avec une invitation en attente pour cette adresse** (insérée en base), `POST /api/auth/sign-up/email` → toujours 400, aucun utilisateur créé, et l'invitation reste utilisable.
  - Après `createUser`, `POST /api/auth/sign-in/email` → 200 ; `GET /api/me` avec le cookie → `isSuperAdmin: false`.
  - `GET /api/me` sans cookie → 401 `UNAUTHENTICATED`.
  - Le script de bootstrap crée un utilisateur avec `isSuperAdmin: true`.
  - `POST /api/auth/update-user` avec `{ isSuperAdmin: true }` ne change pas le champ.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `feat(api): invite-only authentication and superadmin bootstrap`

---

### Task 4: Package de permissions

**Files:**
- Create: `packages/permissions/{package.json,tsconfig.json}`, `packages/permissions/src/{catalog.ts,roles.ts,can.ts,index.ts}`
- Test: `packages/permissions/src/can.test.ts`, `packages/permissions/src/roles.test.ts`

**Interfaces:**
- Produces:
  - `PERMISSIONS` (tableau `as const`) : `workspace.update`, `workspace.delete`, `member.invite`, `member.update`, `member.remove`, `role.manage`, `project.create`, `project.update`, `project.delete`, `sprint.manage`, `sprint.start`, `sprint.close`, `sprint.delete`, `task.create_backlog`, `task.create_sprint`, `task.update`, `task.move`, `task.assign`, `task.delete`, `comment.create`, `comment.update`, `comment.delete`, `label.create`, `label.update`, `label.delete`.
  - `type Permission = (typeof PERMISSIONS)[number]` ; `SCOPABLE: ReadonlySet<Permission>` = `task.update`, `task.move`, `task.delete`, `comment.update`, `comment.delete`.
  - `type Grants = Partial<Record<Permission, "all" | "own">>` ; `validateGrants(g: unknown): Grants` (refuse une permission inconnue, et `"own"` sur une permission non scopable).
  - `BUILT_IN_ROLES: Record<"owner" | "admin" | "editor" | "reader", { name: string; grants: Grants; editable: boolean }>` :
    - `owner` : toutes en `"all"`, `editable: false` ;
    - `admin` : toutes sauf `workspace.delete` ;
    - `editor` : `sprint.*`, `task.*`, `label.*`, `comment.create` en `"all"` ; `comment.update` et `comment.delete` en `"own"` ;
    - `reader` : aucune.
  - `can(grants: Grants, permission: Permission, target?: { actorId: string; authorId: string }): boolean` : vrai si `"all"` ; si `"own"`, vrai seulement quand `target` est fourni et `actorId === authorId`.

- [ ] **Step 1: Failing tests**
  - `can({ "task.update": "all" }, "task.update")` → `true` ; `can({}, "task.update")` → `false`.
  - `can({ "task.update": "own" }, "task.update", { actorId: "u1", authorId: "u1" })` → `true` ; avec `authorId: "u2"` → `false` ; sans `target` → `false`.
  - `validateGrants({ "sprint.start": "own" })` lève une erreur ; `validateGrants({ "nope": "all" })` lève une erreur.
  - `BUILT_IN_ROLES.admin.grants["workspace.delete"]` est `undefined` ; `BUILT_IN_ROLES.owner` contient toutes les permissions de `PERMISSIONS` ; `BUILT_IN_ROLES.reader.grants` est vide ; `BUILT_IN_ROLES.editor.grants["comment.delete"]` vaut `"own"`.
- [ ] **Step 2: Run** — `pnpm --filter @sp/permissions test` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `feat(permissions): permission catalog, built-in roles and can()`

---

### Task 5: Espaces, membres et invitations

**Files:**
- Create: `apps/api/src/workspaces/{routes.ts,service.ts}`, `apps/api/src/invitations/{routes.ts,service.ts}`, `apps/api/src/http/access.ts`
- Test: `apps/api/src/workspaces/workspaces.test.ts`, `apps/api/src/invitations/invitations.test.ts`

**Interfaces:**
- Consumes: `can`, `BUILT_IN_ROLES`, `Grants` (tâche 4) ; `requireSession`, `Mailer` (tâche 3).
- Produces:
  - `loadMembership(db, userId, workspaceId): Promise<Membership | null>` avec `type Membership = { memberId; workspaceId; userId; roleKey; grants: Grants; projectAccess: "all" | { projectIds: string[] } }`. Un super-admin non membre reçoit un `Membership` synthétique aux droits `owner` et `projectAccess: "all"`.
  - `requireWorkspace(permission?: Permission)` (preHandler) : charge `request.membership` depuis `params.workspaceId` ; pas membre → 404 ; permission manquante → 403.
  - `canSeeProject(m: Membership, projectId: string): boolean`.
  - Routes :
    - `POST /api/workspaces` (super-admin seulement, sinon 403) `{ name, ownerEmail }` → `201 { id }`. Crée les 4 rôles intégrés de l'espace ; si l'utilisateur `ownerEmail` existe il devient membre `owner`, sinon une invitation `owner` est créée et envoyée.
    - `GET /api/workspaces` → `[{ id, name, roleKey }]` : les espaces du membre ; tous pour un super-admin.
    - `GET /api/workspaces/:workspaceId/members` → `[{ userId, name, image, roleKey, projectAccess, email? }]`. `email` présent seulement si l'appelant a `member.update` ou est super-admin.
    - `GET /api/workspaces/:workspaceId/capabilities` → `{ roleKey, grants }`.
    - `PATCH /api/workspaces/:workspaceId` (`workspace.update`) `{ name }` ; `DELETE /api/workspaces/:workspaceId` (`workspace.delete`, donc propriétaire ou super-admin) → supprime l'espace et tout son contenu.
    - `DELETE /api/workspaces/:workspaceId/members/:userId` (`member.remove`) : retire le membre et le désassigne de toutes les tâches de l'espace ; le propriétaire ne peut pas être retiré (400).
    - `POST /api/workspaces/:workspaceId/transfer-ownership` (propriétaire ou super-admin) `{ userId }` : la cible, déjà membre, devient `owner` ; l'ancien propriétaire devient `admin`.
    - `PATCH /api/workspaces/:workspaceId/members/:userId` (`member.update`) `{ roleKey?, projectAccess?: "all" | { projectIds: string[] } }`. Le rôle `owner` ne s'attribue ni ne se retire par cette route (400) ; on ne modifie pas son propre membre (400). Passer à un accès limité désassigne la personne des tâches des projets qu'elle perd.
    - `POST /api/workspaces/:workspaceId/invitations` (`member.invite`) `{ email, roleKey, projectIds: string[] | null }` → `201 { id }` ; e-mail normalisé en minuscules ; envoi d'un e-mail qui contient `${APP_URL}/invitations/${token}` ; token aléatoire de 32 octets, seul son hash SHA-256 est stocké ; expiration 7 jours ; l'invitation de quelqu'un qui est déjà membre → 409.
    - `GET /api/workspaces/:workspaceId/invitations` (`member.invite`) → invitations en attente ; `DELETE …/invitations/:id` → révocation ; `POST …/invitations/:id/resend` → nouveau token, nouvelle expiration à 7 jours, nouvel e-mail (l'ancien lien devient invalide).
    - `GET /api/invitations/:token` (public) → `{ workspaceName, email, accountExists }` ; inconnue → 404 ; acceptée, révoquée ou expirée → 410.
    - `POST /api/invitations/:token/accept` :
      1. **Réservation atomique du token** : `UPDATE invitation SET accepted_at = now() WHERE token_hash = $1 AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now() RETURNING *`. Aucune ligne → 404 si le hash est inconnu, 410 sinon. Deux acceptations simultanées du même lien : une seule obtient la ligne.
      2. Si un compte existe pour l'e-mail de l'invitation : exige une session dont l'e-mail est égal (sans casse), sinon 403.
      3. Sinon : corps `{ name, password }` (mot de passe d'au moins 8 caractères) → `createCredentialUser`, puis `auth.api.signInEmail({ body, returnHeaders: true })` et renvoi du `set-cookie`.
      4. Crée le membre avec le rôle et l'accès aux projets de l'invitation.
      5. Si l'étape 2, 3 ou 4 échoue : `accepted_at` est remis à `NULL` pour que le lien reste utilisable, puis l'erreur est renvoyée.

- [ ] **Step 1: Failing tests** (couvrent le point n° 5 du Review Focus)
  - Un utilisateur non super-admin → `POST /api/workspaces` 403.
  - Le super-admin crée un espace pour un e-mail inconnu → une invitation `owner` est envoyée (`mailer.sent[0].to` égal à l'e-mail) ; l'acceptation avec `{ name, password }` crée le compte, et `GET /api/workspaces` de ce compte renvoie l'espace avec `roleKey: "owner"`.
  - Un membre A de l'espace 1 → `GET /api/workspaces/{espace2}/members` 404.
  - Un éditeur liste les membres : aucune entrée n'a de champ `email` ; un admin les voit.
  - Une invitation acceptée puis rejouée → 410 ; une invitation expirée (date passée en base) → 410.
  - **Deux `accept` simultanés** du même lien avec `{ name, password }` différents → un 200 et un 410, un seul compte créé.
  - Un compte créé par `accept` se connecte avec le mot de passe choisi, et `emailVerified` vaut `true`.
  - `accept` avec un mot de passe de 7 caractères → 400, et le lien fonctionne encore ensuite.
  - Une invitation pour `Client@Exemple.fr` acceptée par une session `client@exemple.fr` → 200 ; par une session `autre@exemple.fr` → 403.
  - Un éditeur → `POST …/invitations` 403.
  - Après `resend`, l'ancien token → 404 et le nouveau fonctionne.
  - Un admin → `DELETE /api/workspaces/:id` 403 ; le propriétaire → 204 et l'espace disparaît de `GET /api/workspaces`.
  - Retirer le propriétaire → 400 ; transfert de propriété → la cible a `roleKey: "owner"`, l'ancien propriétaire `admin`.
  - `PATCH` d'un membre vers `projectAccess: { projectIds: [p1] }` le désassigne des tâches de `p2` (vérifié en base après la tâche 7 ; le test est ajouté dans la tâche 7).
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** services puis routes.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `feat(api): workspaces, members and invitations`

---

### Task 6: Projets, colonnes et accès par projet

**Files:**
- Create: `apps/api/src/projects/{routes.ts,service.ts,columns-service.ts}`
- Test: `apps/api/src/projects/projects.test.ts`, `apps/api/src/projects/columns.test.ts`

**Interfaces:**
- Consumes: `requireWorkspace`, `canSeeProject`, `Membership` (tâche 5).
- Produces:
  - `requireProject(permission?: Permission)` (preHandler) : retrouve le projet à partir de `params.projectId`, ou de la ressource de la route (`taskId`, `sprintId`, `columnId`) ; place `request.project` et `request.membership` ; 404 si la ressource ou le projet n'existe pas, si l'appelant n'est pas membre de l'espace ou n'a pas accès au projet ; 403 si la permission manque. Les permissions avec portée (`"own"`) sont vérifiées dans le service, qui connaît l'auteur.
  - Routes :
    - `POST /api/workspaces/:workspaceId/projects` (`project.create`) `{ name, key }` ; `key` = 2 à 10 caractères `[A-Z][A-Z0-9]*`, unique dans l'espace (409 sinon). Crée les colonnes par défaut, dans l'ordre : « À faire », « En cours », « En revue », « Terminé » (`is_done` seulement pour la dernière). Les noms sont stockés tels quels, en français. Un membre limité qui crée un projet y garde l'accès.
    - `GET /api/workspaces/:workspaceId/projects` → seulement les projets accessibles, non archivés.
    - `GET /api/projects/:projectId` ; `PATCH /api/projects/:projectId` (`project.update`) `{ name?, defaultSprintDays? }` ; `POST /api/projects/:projectId/archive` (`project.update`) ; `DELETE /api/projects/:projectId` (`project.delete`) → supprime le projet et son contenu.
    - `GET /api/projects/:projectId/columns` → triées par `position`.
    - `POST /api/projects/:projectId/columns` (`project.update`) `{ name, isDone }` → ajoutée en dernière position.
    - `PATCH /api/columns/:columnId` (`project.update`) `{ name?, isDone?, position? }`.
    - `DELETE /api/columns/:columnId?moveTo=<columnId>` (`project.update`).
  - Règles (dans `columns-service.ts`) : après toute modification, le projet garde au moins une colonne `is_done` et au moins une colonne non `is_done` (sinon 400) ; une colonne qui contient des tâches ne se supprime qu'avec un `moveTo` qui est une autre colonne du même projet (sinon 400) ; ses tâches y sont alors déplacées.

- [ ] **Step 1: Failing tests**
  - Création de projet → 4 colonnes, dans l'ordre, et seule « Terminé » est `isDone`.
  - Clé `web` (minuscules) → 400 ; clé en double dans l'espace → 409 ; même clé dans un autre espace → 201.
  - Un membre limité à `p1` : `GET …/projects` ne liste que `p1` ; `GET /api/projects/{p2}` → 404 ; `GET /api/columns/{colonne de p2}` via `PATCH` → 404 (Review Focus n° 2).
  - Retirer `isDone` de l'unique colonne terminée → 400 ; supprimer l'unique colonne non terminée → 400.
  - Supprimer une colonne non vide sans `moveTo` → 400 ; avec un `moveTo` d'un autre projet → 400 ; avec un `moveTo` valide → 204 et les tâches sont dans la colonne cible (test complété dans la tâche 7).
  - Un lecteur → `POST …/projects` 403.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `feat(api): projects, columns and per-project access`

---

### Task 7: Tâches

**Files:**
- Create: `apps/api/src/tasks/{routes.ts,service.ts,ranking.ts}`
- Test: `apps/api/src/tasks/tasks.test.ts`, `apps/api/src/tasks/ranking.test.ts`

**Interfaces:**
- Consumes: `requireProject`, `can` (tâches 4 et 6).
- Produces:
  - `rankBetween(before: string | null, after: string | null): string` (wrapper de `generateKeyBetween` de `fractional-indexing`) ; `rankAtEnd(last: string | null): string`.
  - `type TaskDto = { id; projectId; key: string /* "WEB-12" */; number; title; description; columnId; priority; assigneeId; authorId; sprintId; planRank; boardRank; startDate; dueDate; createdAt; updatedAt }`.
  - Routes :
    - `POST /api/projects/:projectId/tasks` `{ title, description?, priority?, assigneeId?, sprintId?: string | null }` → `201 TaskDto`. Permission : `task.create_sprint` si `sprintId` est fourni, sinon `task.create_backlog`. Le sprint doit appartenir au projet et ne pas être clôturé (400). Numéro attribué par `UPDATE project SET next_task_number = next_task_number + 1 … RETURNING` dans la même transaction. Colonne = première colonne non terminée. `plan_rank` en fin de section, `board_rank` en fin de colonne. `assigneeId` doit avoir accès au projet (400). Création avec `assigneeId` → exige aussi `task.assign`.
    - `GET /api/tasks/:taskId` ; `GET /api/projects/:projectId/tasks/by-number/:number`.
    - `PATCH /api/tasks/:taskId` `{ title?, description?, priority?, startDate?, dueDate? }` → `task.update` (portée vérifiée avec `authorId`) ; `{ assigneeId }` → `task.assign`.
    - `DELETE /api/tasks/:taskId` → `task.delete` (avec portée).
    - `POST /api/tasks/:taskId/move-project` `{ projectId }` → `task.move` sur la source et `task.create_backlog` sur la cible ; la tâche part dans le backlog de la cible, reçoit un nouveau numéro et la première colonne non terminée de la cible ; son assigné est retiré s'il n'a pas accès à la cible.

- [ ] **Step 1: Failing tests**
  - Première tâche du projet `WEB` → `key: "WEB-1"` ; la suivante `WEB-2`.
  - **Dix créations en parallèle** (`Promise.all`) → numéros 1 à 10, tous distincts (Review Focus n° 3).
  - Une tâche créée est dans la première colonne non terminée et `sprintId: null`.
  - `rankBetween("a0", "a1")` est strictement entre les deux (comparaison de chaînes) ; `rankBetween(null, null)` renvoie une valeur non vide.
  - Rôle personnalisé `{ "task.create_backlog": "all", "task.update": "own" }` (inséré en base) : modifie sa propre tâche → 200 ; celle d'un autre → 403 ; crée dans un sprint → 403.
  - Assigner à un membre sans accès au projet → 400.
  - Membre limité → `GET /api/tasks/{tâche de p2}` 404 (Review Focus n° 2).
  - `move-project` : nouveau numéro dans la cible, `sprintId: null`, assigné retiré s'il n'a pas accès.
  - Complète les tests différés : `PATCH` membre vers un accès limité → ses tâches de `p2` ont `assigneeId: null` (tâche 5) ; suppression de colonne avec `moveTo` → tâches déplacées (tâche 6).
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `feat(api): tasks with per-project numbering`

---

### Task 8: Sprints

**Files:**
- Create: `apps/api/src/sprints/{routes.ts,service.ts}`
- Test: `apps/api/src/sprints/sprints.test.ts`

**Interfaces:**
- Consumes: `requireProject`, `rankAtEnd`, `TaskDto` (tâches 6 et 7).
- Produces:
  - `type SprintDto = { id; projectId; number; name; goal; startDate; endDate; status: "planned" | "active" | "closed"; startedAt; closedAt }`.
  - `proposeDates(project, lastSprint: SprintDto | null, today: string): { startDate: string; endDate: string }` : début = lendemain de la fin du dernier sprint non clôturé (ou `today` s'il n'y en a pas) ; fin = début + `default_sprint_days` − 1 jour.
  - `isTaskDone(task, columnsById): boolean` (colonne `is_done`). Le plan 2 étendra la règle aux sous-tâches.
  - Routes :
    - `POST /api/projects/:projectId/sprints` (`sprint.manage`) `{ name?, goal?, startDate?, endDate? }` → `201 SprintDto` ; numéro = max + 1 dans le projet ; nom par défaut `Sprint ${number}` ; dates proposées par `proposeDates` si absentes ; `endDate < startDate` → 400.
    - `PATCH /api/sprints/:sprintId` (`sprint.manage`) `{ name?, goal?, startDate?, endDate? }` ; sprint clôturé → 409.
    - `DELETE /api/sprints/:sprintId` (`sprint.delete`) : seulement `planned` (sinon 409) ; ses tâches passent `sprint_id = null`, ajoutées en fin de backlog dans leur ordre.
    - `POST /api/sprints/:sprintId/start` (`sprint.start`) `{ name?, goal?, startDate, endDate }` : `planned` seulement (409 sinon) ; si un autre sprint est actif → 409 `CONFLICT` (le conflit de l'index unique est traduit en 409).
    - `POST /api/sprints/:sprintId/close` (`sprint.close`) `{ destination: { type: "backlog" } | { type: "sprint"; sprintId: string } | { type: "new-sprint" } }` → `{ closed: SprintDto; movedTaskIds: string[]; createdSprint?: SprintDto }`. Le sprint doit être `active` (409). Dans une seule transaction : enregistre `sprint_snapshot` pour chaque tâche du sprint ; déplace les tâches non terminées vers la destination (en fin de section, ordre conservé) ; passe le sprint à `closed`. Une destination `sprint` doit être un sprint `planned` du même projet, différent du sprint clôturé (400 sinon).
    - `GET /api/sprints/:sprintId` → `SprintDto` + `snapshot` si clôturé.

- [ ] **Step 1: Failing tests**
  - Trois créations → `Sprint 1`, `Sprint 2`, `Sprint 3` ; `proposeDates` avec 14 jours et un dernier sprint finissant le `2026-12-16` → `{ startDate: "2026-12-17", endDate: "2026-12-30" }`.
  - Démarrer `Sprint 1` → `active` ; démarrer `Sprint 2` ensuite → 409.
  - **Deux démarrages en parallèle** de `Sprint 1` et `Sprint 2` → un 200 et un 409, et un seul sprint actif en base (Review Focus n° 1).
  - Clôture avec 2 tâches terminées et 1 non terminée vers `{ type: "sprint", sprintId: S2 }` → la tâche non terminée est dans S2 ; les 2 terminées restent dans S1 ; `snapshot` de S1 contient 3 lignes, dont 2 `done: true`.
  - Clôture vers `new-sprint` → `createdSprint.number` = max + 1, et la tâche non terminée y est.
  - Destination = le sprint lui-même, un sprint clôturé, ou un sprint d'un autre projet → 400, et le sprint est toujours `active`, sans snapshot (Review Focus n° 4).
  - Supprimer un sprint `planned` avec 2 tâches → 204, tâches dans le backlog ; supprimer le sprint actif → 409.
  - Modifier un sprint clôturé → 409.
  - Un éditeur peut créer, démarrer et clôturer ; un lecteur → 403 sur les trois.
  - Membre limité → `GET /api/sprints/{sprint de p2}` 404.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `feat(api): sprint lifecycle with close snapshot`

---

### Task 9: Vues backlog et board, déplacements

**Files:**
- Create: `apps/api/src/views/{routes.ts,service.ts}` ; Modify: `apps/api/src/tasks/{routes.ts,service.ts}`
- Test: `apps/api/src/views/views.test.ts`, `apps/api/src/tasks/move.test.ts`

**Interfaces:**
- Consumes: `TaskDto`, `SprintDto`, `rankBetween`, `isTaskDone`.
- Produces:
  - `GET /api/projects/:projectId/backlog` → `{ sprints: Array<SprintDto & { tasks: TaskDto[]; counts: { total: number; done: number } }>; backlog: { tasks: TaskDto[] }; closedSprints: Array<Pick<SprintDto, "id" | "number" | "name" | "closedAt">> }`. `sprints` contient l'actif en premier, puis les planifiés par numéro ; les tâches sont triées par `plan_rank`.
  - `GET /api/projects/:projectId/board` → `{ sprint: SprintDto | null; columns: Array<Column & { tasks: TaskDto[] }> }` : tâches du sprint actif seulement, triées par `board_rank` ; colonnes vides quand il n'y a pas de sprint actif.
  - `POST /api/tasks/:taskId/move-plan` (`task.move`, avec portée) `{ sprintId: string | null; beforeTaskId?: string; afterTaskId?: string }` : sprint du même projet, non clôturé (400) ; `plan_rank` recalculé entre les voisins donnés (qui doivent être dans la section cible, sinon 400).
  - `POST /api/tasks/:taskId/move-board` (`task.move`, avec portée) `{ columnId: string; beforeTaskId?: string; afterTaskId?: string }` : colonne du même projet (400).
  - `POST /api/projects/:projectId/tasks/bulk-move-plan` (`task.move`) `{ taskIds: string[]; sprintId: string | null }` : toutes les tâches doivent être du projet et autorisées, sinon 400 / 403 sans rien modifier ; ajoutées en fin de section dans l'ordre de `taskIds`.

- [ ] **Step 1: Failing tests**
  - Backlog avec S1 actif, S2 et S3 planifiés : ordre `[S1, S2, S3]` ; `counts` de S1 = `{ total: 3, done: 1 }` ; un sprint clôturé n'apparaît que dans `closedSprints`.
  - Board sans sprint actif → `sprint: null` et toutes les colonnes ont `tasks: []` ; avec S1 actif → seulement les tâches de S1.
  - `move-plan` d'une tâche du backlog vers S2 entre `t1` et `t2` → l'ordre de S2 devient `[t1, x, t2]`.
  - `move-plan` vers un sprint clôturé → 400 ; vers un sprint d'un autre projet → 400.
  - `move-board` vers « En cours » → `columnId` mis à jour et `counts.done` inchangé ; vers « Terminé » → `counts.done` + 1.
  - `bulk-move-plan` de 3 tâches vers S2 → elles sont en fin de S2, dans l'ordre demandé ; avec une tâche d'un autre projet → 400 et rien n'a bougé.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `feat(api): backlog and board views with drag-and-drop moves`

---

### Task 10: Front — socle, i18n, connexion et invitations

**Files:**
- Create: `apps/web/{package.json,tsconfig.json,vite.config.ts,index.html}`, `apps/web/src/{main.tsx,router.tsx}`, `apps/web/src/api/{client.ts,schema.d.ts}`, `apps/web/src/i18n/{index.ts,fr-FR.json,en-US.json}`, `apps/web/src/features/auth/*`, `apps/web/src/features/workspaces/*`, `apps/web/src/test/setup.ts`
- Modify: `package.json` racine (script `api:types` : `openapi-typescript http://localhost:3000/api/openapi.json -o apps/web/src/api/schema.d.ts`, et un script `api:openapi:dump` côté API qui écrit le JSON sans démarrer le serveur, utilisé en CI)
- Test: `apps/web/src/i18n/i18n.test.ts`, `apps/web/src/features/auth/login-page.test.tsx`, `apps/web/src/features/auth/accept-invitation-page.test.tsx`

**Interfaces:**
- Consumes: routes des tâches 3 et 5 (via `schema.d.ts`).
- Produces:
  - `api` = `createClient<paths>({ baseUrl: "/api", credentials: "include" })` (openapi-fetch). En dev, Vite proxifie `/api` vers l'API.
  - `t()` d'i18next ; langue = préférence stockée (`localStorage` « sp.lang » en plan 1), sinon `navigator.language` qui commence par `fr` → `fr-FR`, sinon `en-US`.
  - Pages : `/login`, `/invitations/$token`, `/` (liste des espaces + création pour le super-admin), garde de route qui redirige vers `/login` sur 401.

- [ ] **Step 1: Failing tests**
  - `i18n.test.ts` : les clés de `fr-FR.json` et `en-US.json` sont identiques (même ensemble, récursivement).
  - `login-page.test.tsx` : soumettre e-mail et mot de passe appelle `POST /api/auth/sign-in/email` (fetch intercepté par MSW) et redirige vers `/` ; une réponse 401 affiche le texte traduit `auth.login.invalid`.
  - `accept-invitation-page.test.tsx` : avec `accountExists: false`, le formulaire demande nom et mot de passe ; une invitation 410 affiche `invitation.expired`.
- [ ] **Step 2: Run** — `pnpm --filter @sp/web test` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `feat(web): app shell, i18n, login and invitation acceptance`

---

### Task 11: Front — projets, membres et réglages des colonnes

**Files:**
- Create: `apps/web/src/features/projects/*`, `apps/web/src/features/members/*`, `apps/web/src/features/settings/columns-settings.tsx`, `apps/web/src/api/queries/{projects.ts,members.ts,capabilities.ts}`, `apps/web/src/features/permissions/use-can.ts`
- Test: `apps/web/src/features/permissions/use-can.test.tsx`, `apps/web/src/features/members/members-page.test.tsx`

**Interfaces:**
- Consumes: `can` de `@sp/permissions` ; routes des tâches 5 et 6.
- Produces:
  - `useCan(workspaceId): (permission: Permission, target?: { authorId: string }) => boolean`, à partir de `GET …/capabilities` et de l'utilisateur courant.
  - Pages : `/w/$workspaceId` (projets + création), `/w/$workspaceId/members` (liste, invitation, changement de rôle et d'accès), `/p/$projectId/settings` (colonnes : ajout, renommage, ordre, « terminé », suppression avec choix de destination).

- [ ] **Step 1: Failing tests**
  - `useCan` renvoie `false` pour `member.invite` avec les droits `editor`, `true` avec ceux d'`admin` ; `true` pour `task.update` avec `"own"` quand `authorId` = utilisateur courant, `false` sinon.
  - `members-page.test.tsx` : avec les droits `editor`, le bouton « Inviter » n'est pas rendu et aucune colonne e-mail n'est affichée.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `feat(web): projects, members and column settings`

---

### Task 12: Front — backlog et sprints

**Files:**
- Create: `apps/web/src/features/backlog/{backlog-page.tsx,sprint-section.tsx,backlog-section.tsx,start-sprint-dialog.tsx,close-sprint-dialog.tsx,drop-target.ts}`, `apps/web/src/api/queries/backlog.ts`
- Test: `apps/web/src/features/backlog/drop-target.test.ts`, `apps/web/src/features/backlog/close-sprint-dialog.test.tsx`, `apps/web/src/features/backlog/backlog-page.test.tsx`

**Interfaces:**
- Consumes: `GET …/backlog`, `move-plan`, `bulk-move-plan`, routes de sprints (tâches 8 et 9).
- Produces:
  - `resolveDrop(sections: Section[], activeTaskId: string, overId: string): { sprintId: string | null; beforeTaskId?: string; afterTaskId?: string } | null` : traduit un dépôt dnd-kit (sur une tâche ou sur une section vide) en corps de `move-plan`. `null` si le dépôt ne change rien.
  - Page `/p/$projectId/backlog` conforme au croquis de la spec §4.2 : sections de sprints (actif en tête, avec « Clôturer » ; planifiés avec « Démarrer », désactivé tant qu'un sprint est actif), « + Créer un sprint », section Backlog avec « + Tâche » (création en ligne), sprints clôturés repliés, sélection multiple + « Déplacer vers… ». Chaque section affiche `done / total`. Mise à jour optimiste de l'ordre, annulée si l'API refuse.
  - `CloseSprintDialog` : affiche les compteurs ; choix de la destination (sprint planifié suivant présélectionné s'il existe, nouveau sprint, backlog) ; sans tâche non terminée, n'affiche qu'une confirmation.

- [ ] **Step 1: Failing tests**
  - `resolveDrop` : dépôt sur la 2ᵉ tâche de S2 en venant du backlog → `{ sprintId: S2, afterTaskId: t1, beforeTaskId: t2 }` ; dépôt sur la section vide S3 → `{ sprintId: S3 }` ; dépôt à la même place → `null`.
  - `CloseSprintDialog` avec S2 planifié → S2 présélectionné ; sans sprint planifié → « Nouveau sprint » présélectionné ; avec 0 tâche non terminée → pas de choix de destination, seulement « Clôturer ».
  - `backlog-page.test.tsx` : avec un sprint actif, les boutons « Démarrer » des sprints planifiés sont désactivés ; un lecteur ne voit ni « + Créer un sprint » ni « + Tâche ».
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `feat(web): backlog with sprint planning`

---

### Task 13: Front — board et liste

**Files:**
- Create: `apps/web/src/features/board/{board-page.tsx,board-column.tsx,task-card.tsx,board-drop.ts}`, `apps/web/src/features/list/list-view.tsx`, `apps/web/src/features/tasks/task-panel.tsx`, `apps/web/src/api/queries/board.ts`
- Test: `apps/web/src/features/board/board-drop.test.ts`, `apps/web/src/features/board/board-page.test.tsx`, `apps/web/src/features/list/list-view.test.tsx`

**Interfaces:**
- Consumes: `GET …/board`, `move-board`, `PATCH /api/tasks/:id`.
- Produces:
  - `resolveBoardDrop(columns, activeTaskId, overId): { columnId; beforeTaskId?; afterTaskId? } | null`.
  - Page `/p/$projectId/board` : en-tête du sprint actif (nom, dates, objectif, « en retard de N jours » si `endDate` est passée) ; colonnes avec cartes (clé, titre, assigné, priorité) ; glisser-déposer ; sans sprint actif, l'état vide de la spec (« Démarrer le prochain sprint » / « Aller au backlog »).
  - Bascule Board / Liste mémorisée par projet (`localStorage` « sp.view.<projectId> ») ; la liste est triable par clé, titre, statut, priorité, assigné.
  - `TaskPanel` (panneau latéral) : titre, description (texte simple en plan 1), statut, priorité, assigné, dates ; champs désactivés selon `useCan`.

- [ ] **Step 1: Failing tests**
  - `resolveBoardDrop` : dépôt dans une colonne vide → `{ columnId }` ; entre deux cartes → voisins corrects.
  - `board-page.test.tsx` : sprint dont `endDate` = hier → affiche la traduction de `board.overdue` avec `count: 1` ; sans sprint actif → affiche l'état vide.
  - `list-view.test.tsx` : un clic sur l'en-tête « Priorité » trie `urgent` avant `low`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `feat(web): sprint board and list view`

---

### Task 14: Vérification e2e dans Chrome

Exécutée par l'agent principal, en pilotant Chrome (outils chrome-devtools), sur `docker compose up -d` + `pnpm dev`, avec Mailpit (`http://localhost:8025`) pour lire les e-mails d'invitation.

**Files:**
- Create: `docs/e2e/2026-12-15-plan-1.md` (scénarios, résultat de chaque étape, captures dans `docs/e2e/img/`)

- [ ] **Step 1: Préparer** — base vide, `bootstrap-superadmin`, serveurs lancés.
- [ ] **Step 2: Scénario A — mise en place** : le super-admin crée l'espace « Équipe » pour un nouvel e-mail ; l'invitation est reçue dans Mailpit ; le propriétaire l'accepte et crée son compte ; il crée le projet `WEB` ; les 4 colonnes par défaut sont présentes.
- [ ] **Step 3: Scénario B — planification** : créer 5 tâches dans le backlog ; créer Sprint 1 et Sprint 2 ; glisser 3 tâches dans Sprint 1 et 1 dans Sprint 2 ; réordonner dans Sprint 1 ; recharger la page → l'ordre est conservé ; sélection multiple de 2 tâches → « Déplacer vers Sprint 2 ».
- [ ] **Step 4: Scénario C — exécution** : démarrer Sprint 1 ; « Démarrer » de Sprint 2 est désactivé ; le board ne montre que les 3 tâches de Sprint 1 ; en glisser une dans « Terminé » ; passer en vue Liste, trier par priorité, revenir au board (la vue reste mémorisée après rechargement).
- [ ] **Step 5: Scénario D — clôture** : clôturer Sprint 1 → la fenêtre indique 1 terminée et 2 non terminées, Sprint 2 est présélectionné ; valider → les 2 tâches sont dans Sprint 2 ; Sprint 1 apparaît dans « Sprints clôturés » et son détail montre les 3 tâches de l'instantané.
- [ ] **Step 6: Scénario E — client limité** : inviter un client avec le rôle Lecteur limité au projet `WEB` dans un espace qui contient aussi un projet `INT` ; il accepte ; il ne voit pas `INT`, ni dans la liste ni par son URL directe (page « introuvable ») ; il ne voit aucun bouton de création ni d'e-mail dans la liste des membres.
- [ ] **Step 7: Scénario F — langues** : passer l'interface en anglais ; aucune clé brute ni texte français ne reste sur les pages backlog, board, membres et réglages.
- [ ] **Step 8:** Tout écart trouvé devient un test qui échoue dans le package concerné, puis une correction (TDD), puis on rejoue le scénario.
- [ ] **Step 9: Commit** — `docs(e2e): plan 1 browser verification`

---

### Task 15: Tests de mutation (Stryker)

Suivre le skill `koul-mutation-testing` (lots throttlés, dossier de suivi, tri des survivants).

**Files:**
- Create: `stryker.config.mjs` (par package), `docs/tests-mutation/{README.md,journal.md,to-decide.md,equivalents.md,batches/}`
- Modify: `package.json` racine (script `mutation`), `.gitignore` (`.stryker-tmp*`, `docs/tests-mutation/reports/`)

- [ ] **Step 1: Installer** `@stryker-mutator/core` et `@stryker-mutator/vitest-runner` (10.1.1) dans `packages/permissions` et `apps/api` ; `concurrency: 2`, rapport JSON.
- [ ] **Step 2: Découper** en sections : `permissions` (`packages/permissions/src/**`), `api-domaine` (`apps/api/src/**/service.ts`, `columns-service.ts`, `ranking.ts`, `views/service.ts`), `api-http` (`apps/api/src/http/**`, `errors.ts`), `web-logique` (`apps/web/src/features/**/{drop-target,board-drop,use-can}.ts`).
- [ ] **Step 3: Mesurer** chaque section lot par lot (`run-batches.sh … before`), noter les scores dans le README de suivi.
- [ ] **Step 4: Trier les survivants** : lacune de test → nouveau test (qui doit échouer avec le mutant appliqué) ; équivalent → `equivalents.md` ; bug suspect → `to-decide.md`, présenté au développeur avant toute correction.
- [ ] **Step 5: Re-mesurer** (`after`) jusqu'aux cibles : **90 %** pour `permissions`, `api-domaine` et `api-http` ; **80 %** pour `web-logique`.
- [ ] **Step 6: Commit** — `test: harden suites with mutation testing` (tests) et `chore: add stryker configuration` (outillage), séparément.
