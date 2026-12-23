# Plan 3 — Contenu des tâches

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Donner du contenu aux tâches : sous-tâches (avec leur règle de clôture), labels, relations, champs personnalisés, description et commentaires en texte riche, historique d'activité.

**Architecture:** Chaque sujet ajoute ses tables dans `packages/db` et son domaine dans `apps/api/src/<domaine>/{routes,service}.ts`, sur le modèle du plan 1. Les vues backlog et board et le détail d'une tâche s'enrichissent au fil des tâches (types `ViewTask` et `TaskDetail` ci-dessous). Le front suit la refonte : panneau de tâche, cartes et lignes enrichis, pages de réglages.

**Tech Stack:** celle du plan 1, plus TipTap 3 (`@tiptap/react`, `@tiptap/starter-kit`, `@tiptap/markdown`, `@tiptap/extension-placeholder`, `@tiptap/extension-list` pour les cases à cocher) dans `apps/web`.

**Spec:** `docs/superpowers/specs/2026-12-15-sprint-planner-design.md` §4.2 (sous-tâches et sprints), §4.3 (cartes), §4.4. Découpage : `docs/superpowers/plans/2026-12-15-00-roadmap.md` (plan « Contenu des tâches »). Interface : `docs/superpowers/specs/2026-12-16-refonte-ui-design.md`.

## Global Constraints

- Toutes les contraintes du plan 1 (`2026-12-15-01-socle-et-sprints.md`, Global Constraints) et de la refonte (jetons de thème, icônes animées, aucune chaîne en dur, contrôles masqués par `useCan`) s'appliquent.
- Une migration Drizzle par tâche d'API qui touche le schéma : `pnpm db:generate`, fichier `packages/db/migrations/000N_*.sql` versionné.
- Chaque tâche d'API régénère les types du front (`pnpm api:types`) et garde `pnpm typecheck` vert ; `openapi.json` et `schema.d.ts` sont commités avec elle.
- Aucune nouvelle permission : labels sur une tâche, relations et valeurs de champs → `task.update` (portée « les miennes » via l'auteur de la tâche) ; définitions de champs → `project.update` ; labels de l'espace → `label.create|update|delete` ; commentaires → `comment.*`.
- Texte riche stocké en **Markdown** (description et commentaires). Le HTML brut n'est jamais interprété : TipTap Markdown avec `html: false`, liens limités à `http:`, `https:`, `mailto:`.
- L'historique enregistre les noms au moment du changement (colonne, sprint, label, champ) : il reste lisible après un renommage ou une suppression.
- Un membre limité ne voit rien d'un projet hors de son accès, y compris au travers d'une relation.

## Review Focus

1. **Déplacer une parente emmène toutes ses sous-tâches** (déplacement dans le plan, déplacement groupé, report à la clôture, changement de projet) : une sous-tâche n'est jamais dans un autre sprint ou un autre projet que sa parente. Tests dans la tâche 2.
2. **Relation vers une tâche d'un projet invisible** pour un membre limité : la relation est absente du détail, et l'indicateur « bloquée » l'ignore. Test dans la tâche 4.
3. **Description ou commentaire contenant du HTML** (`<img src=x onerror=alert(1)>`, lien `javascript:`) : affiché comme du texte, lien retiré. Tests dans les tâches 7 et 8.
4. **Supprimer un label, une option de liste ou un champ en usage** : les tâches perdent proprement la valeur, les vues ne cassent pas. Tests dans les tâches 3 et 5.
5. **Clôture d'un sprint dont une parente est dans « Terminé » avec des sous-tâches ouvertes** : elle est reportée avec ses sous-tâches et l'instantané la marque non terminée. Test dans la tâche 2.

---

## Contrats partagés

Le détail d'une tâche et les éléments des vues s'enrichissent tâche après tâche. Chaque tâche d'API ajoute ses champs dans les schémas Zod de `apps/api/src/tasks/routes.ts` (détail) et `apps/api/src/views/routes.ts` (vues), sans casser les champs existants.

```ts
// GET /api/tasks/:taskId et GET /api/projects/:projectId/tasks/by-number/:number
type TaskDetail = TaskDto & {
  parent: { id: string; key: string; title: string } | null;                  // tâche 2
  subtasks: Array<TaskDto & { done: boolean }>;                                // tâche 2, ordre de numéro
  labelIds: string[];                                                          // tâche 3
  relations: Array<{ id: string; type: "relates" | "blocks" | "blocked_by";
                     task: { id: string; key: string; title: string; done: boolean } }>; // tâche 4
  fieldValues: Record<string, FieldValue>;                                     // tâche 5
};
// Éléments de GET /backlog (sections) et GET /board (colonnes)
type ViewTask = TaskDto & {
  parent: { id: string; key: string; title: string } | null;                  // tâche 2
  subtasks: { total: number; done: number };                                   // tâche 2
  labelIds: string[];                                                          // tâche 3
  blocked: boolean;                                                            // tâche 4
  fieldValues: Record<string, FieldValue>;                                     // tâche 5
};
type FieldValue = string | number | boolean | string[];
```

`TaskDto` gagne `parentId: string | null` (tâche 2). `getBacklog` et `getBoard` reçoivent la `Membership` (tâche 4, pour filtrer les relations visibles).

## Structure des fichiers

```
packages/db/src/schema/
  project.ts          task.parent_id, sprint_snapshot.parent_task_id (tâche 2)
  content.ts          label, task_label, task_relation, custom_field, task_field_value, comment, task_activity
apps/api/src/
  activity/           service.ts (recordActivity, listActivity), routes.ts, activity.test.ts
  tasks/              subtasks.test.ts (+ service, routes)
  labels/             service.ts, routes.ts, labels.test.ts
  relations/          service.ts, routes.ts, relations.test.ts
  fields/             service.ts, routes.ts, values.ts (validation par type), fields.test.ts
  comments/           service.ts, routes.ts, comments.test.ts
apps/web/src/
  components/rich-text/  rich-text-editor.tsx, rich-text.tsx, markdown.ts
  features/tasks/        subtasks-block.tsx, labels-property.tsx, relations-block.tsx,
                         field-property.tsx, activity-tabs.tsx, comments.tsx, activity-list.tsx
  features/labels/       labels-page.tsx, label-chip.tsx, label-colors.ts
  features/settings/     fields-settings.tsx
  api/queries/           labels.ts, fields.ts, comments.ts, activity.ts
```

---

### Task 1: Historique d'activité (API)

**Files:**
- Create: `packages/db/src/schema/content.ts` (table `task_activity`), migration ; `apps/api/src/activity/{service.ts,routes.ts,activity.test.ts}`
- Modify: `packages/db/src/schema/index.ts`, `apps/api/src/app.ts`, `apps/api/src/tasks/service.ts`, `apps/api/src/sprints/service.ts`

**Interfaces:**
- Produces:
  - Table `task_activity (id text pk, task_id → task cascade, actor_id → user, type text, data jsonb, created_at)`, index `(task_id, created_at)`.
  - `type ActivityEntry = { taskId: string; actorId: string; type: ActivityType; data: Record<string, unknown> }` ; `recordActivity(tx: Tx, entries: ActivityEntry[]): Promise<void>` (no-op sur liste vide).
  - `ActivityType` : `created` `{}` ; `field_changed` `{ field: "title" | "description" | "priority" | "startDate" | "dueDate" | "assignee", from?, to? }` (pas de valeurs pour `description`, assigné par id) ; `status_changed` `{ from: { id, name }, to: { id, name } }` ; `sprint_changed` `{ from: { id, name } | null, to: { id, name } | null }` ; `project_moved` `{ fromKey: "WEB-3", toKey: "INT-8" }`. Les tâches suivantes ajoutent leurs types.
  - `GET /api/tasks/:taskId/activity` (lecture) → `Array<{ id, type, actorId, data, createdAt }>` du plus ancien au plus récent.

- [ ] **Step 1: Failing tests** (`activity.test.ts`)
  - Créer une tâche → une entrée `created` avec l'auteur comme `actorId`.
  - `PATCH { title, priority }` → deux `field_changed` (`title` avec `from`/`to`, `priority` `none` → `high`) ; `PATCH` sans changement réel (même valeur) → aucune entrée.
  - `move-board` vers une autre colonne → `status_changed` avec les noms des colonnes ; réordonner dans la même colonne → aucune entrée.
  - `move-plan` du backlog vers « Sprint 1 », `bulk-move` et report à la clôture → `sprint_changed` (`actorId` = celui qui clôture) ; réordonner dans la même section → rien.
  - `move-project` → `project_moved` avec les deux clés.
  - Renommer ensuite la colonne : l'entrée garde l'ancien nom.
  - Membre limité → `GET /api/tasks/{tâche de p2}/activity` 404.
- [ ] **Step 2: Run** `pnpm --filter @sp/api exec vitest run src/activity` → FAIL.
- [ ] **Step 3: Implement** : table et migration ; `recordActivity` appelé dans la transaction de chaque mutation (`updateTask` passe dans une transaction) ; route enregistrée dans `app.ts`.
- [ ] **Step 4: Run** les tests de `src/activity` et `src/tasks`, `src/sprints` → PASS ; `pnpm api:types`, `pnpm typecheck`.
- [ ] **Step 5: Commit** — `feat(api): task activity history`

---

### Task 2: Sous-tâches (API)

**Files:**
- Modify: `packages/db/src/schema/project.ts` (+ migration), `apps/api/src/tasks/{service.ts,routes.ts}`, `apps/api/src/sprints/service.ts`, `apps/api/src/views/{service.ts,routes.ts}`
- Test: `apps/api/src/tasks/subtasks.test.ts`

**Interfaces:**
- Consumes: `recordActivity` (tâche 1).
- Produces:
  - `task.parent_id text → task(id) on delete cascade`, index ; `sprint_snapshot.parent_task_id text null`.
  - `POST /api/tasks/:taskId/subtasks { title, assigneeId? }` → `201 TaskDto`. Permission comme `createTask` (`task.create_sprint` si la parente est dans un sprint, sinon `task.create_backlog`, plus `task.assign` avec un assigné). La sous-tâche prend le projet et le sprint de sa parente, son propre numéro, la première colonne non terminée, `board_rank` en fin de colonne. Parente qui est déjà une sous-tâche → 400 ; parente dans un sprint clôturé → 409. Activité `subtask_added { id, key }` sur la parente et `created` sur la sous-tâche.
  - `isTaskDone(task, columnsById, subtasks?: { columnId }[]): boolean` : la colonne est « terminé » **et** toutes les sous-tâches le sont.
  - `TaskDetail.parent`, `TaskDetail.subtasks` ; `ViewTask.parent`, `ViewTask.subtasks`.
  - Backlog : les sections ne listent que les parentes (`parent_id IS NULL`), `counts` compte les parentes avec la nouvelle règle. Board : toutes les tâches du sprint actif, sous-tâches comprises (avec `parent`).
  - Rangs : `lastPlanRank`, `sectionTasks` et les déplacements dans le plan ignorent les sous-tâches.

- [ ] **Step 1: Failing tests** (`subtasks.test.ts`)
  - Créer 2 sous-tâches sous `WEB-1` (dans Sprint 1) → `WEB-2`, `WEB-3`, `sprintId` = Sprint 1, `parentId` = `WEB-1` ; `GET /api/tasks/WEB-1` → `subtasks` dans l'ordre des numéros, `done: false`.
  - Sous-tâche d'une sous-tâche → 400 ; parente dans un sprint clôturé → 409 ; lecteur → 403.
  - Backlog : Sprint 1 liste `WEB-1` seule avec `subtasks: { total: 2, done: 0 }` ; board : 3 cartes, `parent.key` = `WEB-1` sur les deux sous-tâches.
  - **Review Focus 1** : `move-plan` de `WEB-1` vers le backlog, `bulk-move` vers Sprint 2 et `move-project` vers `INT` → les sous-tâches suivent à chaque fois (même `sprintId`, même `projectId`, nouveaux numéros dans `INT`, assigné retiré s'il n'a pas accès). `move-plan` ou `move-project` d'une sous-tâche → 400. `move-board` d'une sous-tâche → 200.
  - **Review Focus 5** : `WEB-1` dans « Terminé », une sous-tâche ouverte, clôture vers Sprint 2 → `WEB-1` et ses 2 sous-tâches dans Sprint 2 ; `counts.done` valait 0 avant la clôture ; l'instantané a 3 lignes, `WEB-1` `done: false`, sous-tâches avec `parent_task_id`.
  - Supprimer `WEB-1` → ses sous-tâches sont supprimées.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** ; le commentaire « Le plan 2 étendra… » de `isTaskDone` disparaît.
- [ ] **Step 4: Run** tous les tests de l'API (`pnpm --filter @sp/api test`) → PASS ; `pnpm api:types`, `pnpm typecheck`.
- [ ] **Step 5: Commit** — `feat(api): subtasks that follow their parent`

---

### Task 3: Labels (API)

**Files:**
- Create: `apps/api/src/labels/{service.ts,routes.ts,labels.test.ts}` ; Modify: `content.ts` (+ migration), `apps/api/src/app.ts`, tâches et vues (labelIds)

**Interfaces:**
- Produces:
  - `label (id, workspace_id → workspace cascade, name, color, created_at)`, unique `(workspace_id, lower(name))` ; `task_label (task_id → task cascade, label_id → label cascade)` pk des deux.
  - `LABEL_COLORS = ["gray", "red", "orange", "yellow", "green", "teal", "blue", "purple", "pink"] as const` exporté par `labels/service.ts` ; `type LabelDto = { id; workspaceId; name; color }`.
  - `GET /api/workspaces/:workspaceId/labels` (tout membre), `POST` (`label.create`) `{ name, color }`, `PATCH /api/workspaces/:workspaceId/labels/:labelId` (`label.update`), `DELETE` (`label.delete`) → 204. Nom déjà pris (sans casse) → 409.
  - `PUT /api/tasks/:taskId/labels { labelIds: string[] }` (`task.update`, portée auteur) → `{ labelIds }`. Label d'un autre espace ou inconnu → 400. Activité `labels_changed { added: string[], removed: string[] }` (noms) si l'ensemble change.
  - `TaskDetail.labelIds`, `ViewTask.labelIds` (ordre des noms).

- [ ] **Step 1: Failing tests**
  - Créer `Bug` (red) puis `bug` → 409 ; lecteur : liste 200, création 403 ; éditeur : création 201.
  - `PUT` `[Bug, UX]` sur `WEB-1` → détail et vues ont les 2 ids ; activité `labels_changed` avec `added: ["Bug", "UX"]` ; même `PUT` répété → pas de nouvelle entrée.
  - Label d'un autre espace → 400. Rôle `{ "task.update": "own" }` sur la tâche d'un autre → 403.
  - **Review Focus 4** : supprimer `Bug` → `WEB-1` n'a plus que `UX`, backlog et board répondent 200.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS ; `pnpm api:types`, `pnpm typecheck`.
- [ ] **Step 5: Commit** — `feat(api): workspace labels`

---

### Task 4: Relations (API)

**Files:**
- Create: `apps/api/src/relations/{service.ts,routes.ts,relations.test.ts}` ; Modify: `content.ts` (+ migration), `app.ts`, tâches, vues

**Interfaces:**
- Produces:
  - `task_relation (id, source_task_id → task cascade, target_task_id → task cascade, type "relates" | "blocks", created_by → user, created_at)`, check `source <> target`. **Une seule relation par paire de tâches, quel que soit le type** (index unique sur `least/greatest` des deux ids) : changer le type = supprimer puis recréer ; le sélecteur de la tâche 11 exclut les tâches déjà liées.
  - `POST /api/tasks/:taskId/relations { targetTaskId, type: "relates" | "blocks" | "blocked_by" }` (`task.update` sur `taskId`, portée auteur) → `201 { id, type, task }` vu depuis `taskId`. `blocked_by` est stocké comme `blocks` inversé. Cible invisible, d'un autre espace ou inexistante → 404 ; elle-même → 400 ; relation déjà présente dans un sens ou dans l'autre → 409.
  - `DELETE /api/tasks/:taskId/relations/:relationId` (même permission ; la relation doit concerner `taskId`, sinon 404) → 204.
  - Activité sur les deux tâches : `relation_added` / `relation_removed { type, key }` (type vu depuis chaque tâche).
  - `TaskDetail.relations` : seulement les relations dont l'autre tâche est visible par le membre. `ViewTask.blocked` : au moins une relation « bloquée par » une tâche visible non terminée (règle `isTaskDone` de la tâche 2).
  - `getBacklog(db, m, projectId)`, `getBoard(db, m, projectId)`.

- [ ] **Step 1: Failing tests**
  - `WEB-1 blocks WEB-2` → `WEB-2` a `blocked: true` dans le board et `relations[0].type = "blocked_by"` ; `WEB-1` passé dans « Terminé » → `blocked: false`.
  - `relates` créée depuis `WEB-1` vers `WEB-2`, puis depuis `WEB-2` vers `WEB-1` → 409.
  - Relation vers `INT-1` (autre projet, même espace) → 201 pour le propriétaire.
  - **Review Focus 2** : membre limité à `WEB` → `GET WEB-3` ne montre pas la relation avec `INT-1`, et `WEB-3` bloquée seulement par `INT-1` a `blocked: false` ; `POST` vers `INT-1` → 404.
  - Supprimer la relation depuis l'autre tâche → 204 ; `relationId` qui ne concerne pas `taskId` → 404.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** API → PASS ; `pnpm api:types`, `pnpm typecheck`.
- [ ] **Step 5: Commit** — `feat(api): task relations and blocked flag`

---

### Task 5: Champs personnalisés (API)

**Files:**
- Create: `apps/api/src/fields/{service.ts,routes.ts,values.ts,fields.test.ts}` ; Modify: `content.ts` (+ migration), `app.ts`, tâches, vues

**Interfaces:**
- Produces:
  - `custom_field (id, project_id → project cascade, name, type "text" | "number" | "date" | "select" | "multi_select" | "checkbox", options jsonb Array<{ id, label }>, required bool, position int)` ; `task_field_value (task_id → task cascade, field_id → custom_field cascade, value jsonb)` pk des deux.
  - `GET /api/projects/:projectId/fields` (lecture), `POST` (`project.update`) `{ name, type, options?: string[], required? }` (options générées avec un id), `PATCH /api/projects/:projectId/fields/:fieldId` `{ name?, required?, position?, options?: Array<{ id?: string; label: string }> }` (le type ne change pas ; une option sans `id` est créée, une option absente est supprimée), `DELETE` → 204.
  - `validateValue(field, value: unknown): FieldValue` dans `values.ts` : texte ≤ 2000 caractères, nombre fini, date ISO `YYYY-MM-DD`, `select` = id d'option, `multi_select` = ids d'options sans doublon, `checkbox` = booléen ; sinon 400.
  - `PUT /api/tasks/:taskId/fields/:fieldId { value: FieldValue | null }` (`task.update`, portée auteur) ; `null` efface la valeur, refusé (400) si le champ est obligatoire. Champ d'un autre projet → 404. Activité `field_value_changed { field: name }`.
  - « Obligatoire » : la valeur ne peut pas être effacée, et le panneau signale un champ obligatoire vide. La création rapide n'est pas bloquée (décision de ce plan).
  - Décisions prises à l'implémentation : nom de champ unique par projet sans casse (409), 50 champs par projet et 100 options par champ au plus, libellés d'options uniques sans casse ; `[]` et `""` valent effacement ; positions contiguës ; valeurs modifiables dans un sprint clôturé (comme les autres champs) ; **une tâche déplacée vers un autre projet perd ses valeurs de champs** (et celles de ses sous-tâches), et la confirmation de déplacement du front le dit.
  - `TaskDetail.fieldValues`, `ViewTask.fieldValues` (clé = id du champ).

- [ ] **Step 1: Failing tests**
  - `validateValue` : un cas valide et un cas invalide par type (`"abc"` pour un nombre, `"2026-02-30"` pour une date, id inconnu pour `select`, doublon pour `multi_select`).
  - Créer « Estimation » (`number`) et « Équipe » (`select`, `["Front", "Back"]`) ; éditeur → `POST` 403 ; admin → 201.
  - `PUT` 3 sur `WEB-1` → détail et board ont `fieldValues[estimation] = 3` ; `null` sur un champ obligatoire → 400.
  - **Review Focus 4** : retirer l'option « Front » utilisée → la valeur disparaît des tâches (`select` : clé absente ; `multi_select` : option retirée du tableau) ; supprimer le champ → valeurs supprimées, vues 200.
  - Membre limité → `GET /api/projects/{p2}/fields` 404.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** API → PASS ; `pnpm api:types`, `pnpm typecheck`.
- [ ] **Step 5: Commit** — `feat(api): custom fields per project`

---

### Task 6: Commentaires (API)

**Files:**
- Create: `apps/api/src/comments/{service.ts,routes.ts,comments.test.ts}` ; Modify: `content.ts` (+ migration), `app.ts`

**Interfaces:**
- Produces:
  - `comment (id, task_id → task cascade, author_id → user, body text, created_at, edited_at null)`, index `(task_id, created_at)`.
  - `type CommentDto = { id; taskId; authorId; body; createdAt; editedAt: string | null }`.
  - `GET /api/tasks/:taskId/comments` (lecture, du plus ancien au plus récent), `POST` (`comment.create`) `{ body }` (Markdown, rogné, 1 à 20 000 caractères) → 201, `PATCH /api/tasks/:taskId/comments/:commentId` (`comment.update`, portée = auteur du commentaire) → `editedAt` renseigné, `DELETE` (`comment.delete`, portée) → 204. Commentaire d'une autre tâche → 404. Activité `comment_added` sur la tâche (sans le texte).

- [ ] **Step 1: Failing tests**
  - Éditeur commente, modifie son commentaire (200, `editedAt` non nul), ne peut ni modifier ni supprimer celui d'un autre (403) ; admin supprime celui d'un autre (204) ; lecteur → `POST` 403, `GET` 200.
  - Corps vide ou d'espaces → 400 ; 20 001 caractères → 400.
  - Le corps est rendu tel quel (Markdown brut, aucune transformation côté serveur).
  - Membre limité → `GET` sur une tâche de `p2` → 404.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS ; `pnpm api:types`, `pnpm typecheck`.
- [ ] **Step 5: Commit** — `feat(api): task comments`

---

### Task 7: Éditeur de texte riche et description (front)

**Files:**
- Create: `apps/web/src/components/rich-text/{rich-text-editor.tsx,rich-text.tsx,markdown.ts,rich-text.test.tsx}`
- Modify: `apps/web/src/features/tasks/task-panel.tsx` (bloc `Description`), catalogues i18n, `apps/web/package.json`

**Interfaces:**
- Produces:
  - `<RichTextEditor value: string; onChange?: (md: string) => void; onSubmit?: (md: string) => void; onCancel?: () => void; placeholder: string; autoFocus?: boolean; ariaLabel: string />` : TipTap + StarterKit + Markdown (`html: false`) + Placeholder + liste de cases ; barre d'outils (gras, italique, barré, code, titre, listes, cases, citation, bloc de code, lien) avec boutons traduits et `aria-pressed` ; ⌘/Ctrl+Entrée → `onSubmit`, Échap → `onCancel`.
  - `<RichText markdown: string />` : rendu en lecture seule (TipTap non éditable).
  - `safeHref(href: string): string | null` dans `markdown.ts` : `http:`, `https:`, `mailto:` seulement.
- [ ] **Step 1: Failing tests**
  - `<RichText markdown="**gras** et [lien](https://ex.fr)">` → `<strong>gras</strong>` et un lien `https://ex.fr` ouvert dans un nouvel onglet (`rel="noopener noreferrer"`).
  - **Review Focus 3** : `<img src=x onerror=alert(1)>` → aucun élément `img`, texte visible ; `[x](javascript:alert(1))` → aucun `href` en `javascript:`.
  - `safeHref` : trois schémas autorisés, `javascript:` et `data:` refusés.
  - Panneau : modifier la description puis quitter le champ → `PATCH { description }` avec le Markdown ; Échap → aucun appel et texte d'origine restauré ; un lecteur voit le rendu sans barre d'outils.
- [ ] **Step 2: Run** `pnpm --filter @sp/web exec vitest run src/components/rich-text src/features/tasks` → FAIL.
- [ ] **Step 3: Implement** ; styles du rendu (titres, listes, code) avec les jetons de thème.
- [ ] **Step 4: Run** → PASS ; `pnpm typecheck`, `pnpm run lint`.
- [ ] **Step 5: Commit** — `feat(web): rich text description`

---

### Task 8: Commentaires et historique (front)

**Files:**
- Create: `apps/web/src/features/tasks/{activity-tabs.tsx,comments.tsx,activity-list.tsx,comments.test.tsx,activity-list.test.tsx}`, `apps/web/src/api/queries/{comments.ts,activity.ts}`, `apps/web/src/components/ui/tabs.tsx` (shadcn)
- Modify: `task-panel.tsx` (sous la description), catalogues i18n

**Interfaces:**
- Consumes: `RichTextEditor`, `RichText` (tâche 7) ; routes des tâches 1 et 6 ; `membersQuery` pour les noms.
- Produces: onglets « Commentaires » (par défaut) et « Historique » sous la description.
  - Commentaires : liste (avatar, nom, date relative, « modifié »), éditeur d'ajout (⌘/Ctrl+Entrée envoie), modifier / supprimer selon `can("comment.update" | "comment.delete", { authorId })`, suppression confirmée.
  - Historique : une ligne traduite par type d'entrée (`activity.<type>`, avec valeurs : colonnes, sprints, priorités traduites, assigné par nom, « un membre » si inconnu), date relative avec la date exacte en infobulle.
- [ ] **Step 1: Failing tests**
  - Ajouter un commentaire → `POST` puis il apparaît ; corps vide → bouton désactivé.
  - Éditeur limité à « les miennes » : boutons modifier/supprimer sur son commentaire seulement ; lecteur : ni éditeur d'ajout ni actions.
  - **Review Focus 3** : un commentaire `<img src=x onerror=alert(1)>` s'affiche en texte.
  - Historique : `status_changed` → « Olivia a changé le statut : À faire → En cours » (fr) et la phrase anglaise ; `sprint_changed` vers le backlog ; type inconnu → ligne générique, pas d'erreur.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** web → PASS ; `pnpm typecheck`, `pnpm run lint`.
- [ ] **Step 5: Commit** — `feat(web): comments and activity in the task panel`

---

### Task 9: Sous-tâches (front)

**Files:**
- Create: `apps/web/src/features/tasks/{subtasks-block.tsx,subtasks-block.test.tsx}`
- Modify: `task-panel.tsx`, `features/board/task-card.tsx`, `features/backlog/task-row.tsx`, `features/backlog/close-sprint-dialog.tsx`, `features/board/board-page.tsx` (avertissement), `api/queries/board.ts` (types), catalogues i18n

**Interfaces:**
- Consumes: `TaskDetail.parent|subtasks`, `ViewTask.parent|subtasks`, `POST /api/tasks/:taskId/subtasks` (tâche 2).
- Produces:
  - Panneau : bloc « Sous-tâches » sous la description (barre de progression `done/total`, lignes cliquables qui ouvrent la sous-tâche dans le panneau, ajout rapide si `task.create_backlog` / `task.create_sprint` selon le sprint de la parente) ; une sous-tâche affiche un lien vers sa parente dans l'en-tête et n'a pas de bloc « Sous-tâches ».
  - Carte du board : référence de la parente (`WEB-1`) au-dessus du titre ; compteur `2/3` sur une parente. Ligne du backlog : compteur `2/3`.
  - Fenêtre de clôture : une parente terminée avec des sous-tâches ouvertes est comptée non terminée et listée (« WEB-1 : terminée, mais 2 sous-tâches ouvertes »).
  - Passer une parente dans une colonne « terminé » avec des sous-tâches ouvertes, en la glissant sur le board ou par le statut du panneau : toast d'avertissement, le déplacement est fait.
  - Supprimer une parente : la confirmation indique le nombre de sous-tâches supprimées avec elle.
- [ ] **Step 1: Failing tests** : chaque comportement ci-dessus, plus le lecteur sans ajout rapide.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** web → PASS ; `pnpm typecheck`, `pnpm run lint`.
- [ ] **Step 5: Commit** — `feat(web): subtasks`

---

### Task 10: Labels (front)

**Files:**
- Create: `apps/web/src/features/labels/{labels-page.tsx,label-chip.tsx,label-colors.ts,labels-page.test.tsx}`, `apps/web/src/features/tasks/{labels-property.tsx,labels-property.test.tsx}`, `apps/web/src/api/queries/labels.ts`
- Modify: `router.tsx` (`/w/$workspaceId/labels`), `features/shell/app-sidebar.tsx` (lien « Labels » sous « Membres »), `task-panel.tsx`, `task-card.tsx`, `task-row.tsx`, catalogues i18n

**Interfaces:**
- Consumes: routes de la tâche 3, `LABEL_COLORS`.
- Produces:
  - `labelColorClass(color): string` dans `label-colors.ts` : classes de fond et de texte lisibles en clair et en sombre (couleurs fixes acceptées pour les labels, comme les priorités).
  - Page « Labels » de l'espace : liste, créer (nom + pastille de couleur), renommer, changer la couleur, supprimer avec confirmation, selon `label.*`.
  - Propriété « Labels » du panneau : sélecteur multiple avec recherche ; « Créer « xxx » » si le texte ne correspond à aucun label et `label.create`.
  - Pastilles sur les cartes et les lignes (3 au plus, puis `+N`).
- [ ] **Step 1: Failing tests** : création et suppression sur la page (et boutons masqués pour un lecteur) ; sélection dans le panneau → `PUT` avec les ids ; création à la volée ; carte avec 5 labels → 3 pastilles et `+2`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** web → PASS ; `pnpm typecheck`, `pnpm run lint`.
- [ ] **Step 5: Commit** — `feat(web): labels`

---

### Task 11: Relations (front)

**Files:**
- Create: `apps/web/src/features/tasks/{relations-block.tsx,relations-block.test.tsx}`
- Modify: `task-panel.tsx`, `task-card.tsx`, `task-row.tsx`, catalogues i18n

**Interfaces:**
- Consumes: `TaskDetail.relations`, `ViewTask.blocked`, routes de la tâche 4.
- Produces:
  - Bloc « Relations » du panneau, sous les sous-tâches : groupes « Bloque », « Bloquée par », « Liée à » ; chaque ligne ouvre la tâche liée (clé barrée si terminée ; tâche d'un autre projet → route de ce projet) ; ajout par un sélecteur (type + recherche parmi les tâches du projet par clé ou titre) ; retrait par ligne ; masqués sans `task.update`.
  - Décision à la revue : le backlog ne liste que les parentes et ignore les sprints clôturés, donc le sélecteur s'appuie sur `GET /api/projects/:projectId/tasks/search?q=&limit=` (clé ou titre, parentes et sous-tâches de tout état, 20 par défaut, 50 au plus). La recherche globale reste au plan 6.
  - Indicateur « bloquée » (icône + infobulle traduite) sur les cartes et les lignes.
- [ ] **Step 1: Failing tests** : ajout « bloque WEB-2 » → `POST { type: "blocks" }` ; retrait ; carte `blocked` → icône avec nom accessible ; lecteur sans ajout ni retrait.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** web → PASS ; `pnpm typecheck`, `pnpm run lint`.
- [ ] **Step 5: Commit** — `feat(web): task relations`

---

### Task 12: Champs personnalisés (front)

**Files:**
- Create: `apps/web/src/features/settings/{fields-settings.tsx,fields-settings.test.tsx}`, `apps/web/src/features/tasks/{field-property.tsx,field-property.test.tsx}`, `apps/web/src/api/queries/fields.ts`
- Modify: `features/settings/project-settings-page.tsx` (section sous les colonnes), `task-panel.tsx`, `task-card.tsx`, catalogues i18n

**Interfaces:**
- Consumes: routes de la tâche 5.
- Produces:
  - Réglages du projet, section « Champs personnalisés » : liste ordonnée, créer (nom, type, options, obligatoire), renommer, éditer les options, réordonner, supprimer avec confirmation.
  - Panneau : une propriété par champ, dans l'ordre, éditeur adapté au type (texte, nombre, calendrier de la refonte, liste simple, liste multiple, case) ; champ obligatoire vide signalé ; erreur 400 affichée sans perdre la saisie.
  - Carte du board : champs remplis en petites puces (`Nom : valeur`), 3 au plus.
- [ ] **Step 1: Failing tests** : création d'un champ `select` avec 2 options ; un éditeur par type envoie la bonne valeur (`number` → nombre, `multi_select` → tableau, `checkbox` → booléen) ; effacer un champ obligatoire → bouton d'effacement absent ; éditeur de rôle sans `project.update` → section en lecture seule.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** web → PASS ; `pnpm typecheck`, `pnpm run lint`.
- [ ] **Step 5: Commit** — `feat(web): custom fields`

---

### Task 13: Vérification dans le navigateur

Exécutée par l'agent principal (comme la tâche 14 du plan 1), serveurs de dev lancés, clair et sombre, fr et en, 1365 px et 390 px.

**Files:** Create: `docs/e2e/2026-12-17-contenu-des-taches.md` (+ captures `docs/e2e/img/contenu-*.png`)

- [ ] **Step 1:** Sous-tâches : en créer 2, en terminer une, clôturer le sprint avec la parente dans « Terminé » → la fenêtre la signale, elle est reportée avec ses sous-tâches ; l'instantané la montre non terminée.
- [ ] **Step 2:** Labels : créer depuis le panneau, voir les pastilles sur le backlog et le board, supprimer le label depuis la page « Labels ».
- [ ] **Step 3:** Relations : `WEB-1` bloque `WEB-2`, indicateur sur la carte, disparu quand `WEB-1` est terminée ; le client limité ne voit pas une relation vers `INT`.
- [ ] **Step 4:** Champs : créer « Estimation » et « Équipe », les remplir, les voir sur la carte ; retirer une option utilisée.
- [ ] **Step 5:** Description et commentaires : mise en forme (gras, liste, case, lien), commentaire modifié puis supprimé, collage de `<img src=x onerror=alert(1)>` affiché en texte ; l'onglet « Historique » retrace toutes les actions précédentes.
- [ ] **Step 6:** Tout écart → test qui échoue, correction, scénario rejoué. **Commit** — `docs: visual check of task content`

---

### Task 14: Tests de mutation

Même méthode que la tâche 15 du plan 1 (`docs/tests-mutation/README.md`).

- [ ] **Step 1:** Ajouter les lots : `api-content` (`src/activity/service.ts`, `src/labels/service.ts`, `src/relations/service.ts`, `src/fields/{service,values}.ts`, `src/comments/service.ts`) ; re-mesurer `api-tasks` et `api-sprints` ; `web-logique` + `src/components/rich-text/markdown.ts`.
- [ ] **Step 2:** Mesurer, trier les survivants (test qui tue, `equivalents.md`, `to-decide.md` présenté au développeur), re-mesurer jusqu'aux cibles du plan 1 (90 % API, 80 % web).
- [ ] **Step 3: Commit** — `test: harden task content suites with mutation testing`
