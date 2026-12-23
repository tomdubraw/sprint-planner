# Plan 4 — Pièces jointes

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Joindre des fichiers aux tâches : capture collée ou fichier déposé dans la description ou un commentaire (inséré dans le texte), liste « Pièces jointes » par tâche, lecture contrôlée par l'API à chaque requête.

**Architecture:** Un domaine `apps/api/src/attachments/` (pilotes de stockage, détection de type, service, routes) sur le modèle des plans 1 et 3. L'API sert elle-même les octets (`GET /api/attachments/:attachmentId`), quel que soit le pilote. Les fichiers des lignes supprimées passent par une corbeille alimentée par un déclencheur PostgreSQL, purgée après chaque suppression. Côté front, un contexte `AttachmentsContext` fournit la liste de la tâche et l'envoi aux composants de texte riche, qui gagnent un nœud image restreint et l'envoi au collage ou au dépôt.

**Tech Stack:** celle du plan 3, plus `@fastify/multipart` et `@aws-sdk/client-s3` (avec `@aws-sdk/lib-storage` si utile pour l'envoi en flux) dans `apps/api`, un conteneur MinIO (Testcontainers) pour les tests du pilote S3, `@tiptap/extension-image` dans `apps/web`.

**Spec:** `docs/superpowers/specs/2026-12-20-pieces-jointes-design.md` (complète `2026-12-15-sprint-planner-design.md` §4.4 et §5).

## Global Constraints

- Toutes les contraintes des plans 1, 2 et 3 s'appliquent (jetons de thème, aucune chaîne en dur, contrôles masqués par les droits, une migration Drizzle versionnée par tâche qui touche le schéma, `pnpm api:types` et `pnpm typecheck` verts à chaque tâche d'API).
- Aucune nouvelle permission. Joindre depuis la description ou la liste : `task.update` (portée « les miennes » = auteur de la tâche). Joindre depuis un commentaire : `comment.create`. Supprimer : l'auteur de l'envoi, ou `task.update` en portée `all`. Lire : accès au projet **actuel** de la tâche.
- Projet invisible : 404, jamais 403, en lecture comme en écriture.
- Taille maximale : `ATTACHMENT_MAX_BYTES`, défaut `26214400` (25 Mo) ; au-delà, 413 et rien de conservé.
- Type réel d'après la signature : PNG, JPEG, GIF, WebP → `image` ; PDF → `pdf` ; reste → `file` (`application/octet-stream`). Refusés (400 « Ce type de fichier n'est pas accepté ») d'après la signature (`MZ`, ELF `\x7fELF`, Mach-O `feedface`/`feedfacf`/`cafebabe` et leurs inverses, `#!`) **et** d'après l'extension : `.exe .msi .bat .cmd .com .scr .ps1 .sh .app .dmg .jar .js .vbs .dll`.
- En-têtes de lecture : `Content-Disposition` `inline` pour `image` et `pdf`, `attachment` sinon, avec `filename*=UTF-8''…` ; `X-Content-Type-Options: nosniff` ; `Content-Security-Policy: sandbox; default-src 'none'` ; `Cache-Control: private, no-cache` ; `ETag` = identifiant.
- URL d'une pièce jointe dans le Markdown : exactement `/api/attachments/{id}`, `id` cuid2 (`^[a-z0-9]+$`). Image : `![nom](/api/attachments/{id})`, autre : `[nom](/api/attachments/{id})`.
- Au plus 3 envois simultanés côté front, pour toute l'application.
- Textes en fr-FR et en-US.

## Review Focus

1. **Envoi pendant la suppression de la tâche, du projet ou de l'espace** : aucun fichier sans ligne, aucune ligne sans fichier. Tests dans la tâche 3 (entrelacement forcé avec `holdTx` / `waitsForLock`).
2. **Fichier déguisé** : un exécutable renommé `capture.png` est refusé ; une page HTML renommée `capture.png` est servie en `application/octet-stream` + `attachment`, jamais affichée. Tests dans la tâche 2.
3. **Revalidation du cache après retrait d'accès** : un membre retiré qui renvoie `If-None-Match` reçoit 404, pas 304. Test dans la tâche 2.
4. **Nom de fichier hostile** (`../../etc/passwd`, `a"b\r\nX-Injected: 1.png`, 300 caractères, nom vide) : nettoyé en base, en-tête `Content-Disposition` valide et sans injection. Tests dans la tâche 2.
5. **Image Markdown qui n'est pas une pièce jointe** (`![x](https://ex.fr/p.png)`, `![x](/api/attachments/../users)`, `![x](/api/attachments/ABC)`) : aucun élément `img` dans le rendu. Tests dans la tâche 5.

---

## Contrats partagés

```ts
// apps/api/src/attachments/storage.ts
export interface Storage {
  /** Écrit tout le flux sous `key`. Rejette si le flux échoue (taille dépassée…) ; dans ce cas rien ne reste sous `key`. */
  put(key: string, body: Readable): Promise<void>;
  /** Flux du fichier ; rejette `StorageNotFoundError` si la clé n'existe pas. */
  get(key: string): Promise<Readable>;
  /** Idempotent : une clé absente n'est pas une erreur. */
  delete(key: string): Promise<void>;
}

// GET /api/tasks/:taskId/attachments, POST /api/tasks/:taskId/attachments (201)
type AttachmentDto = {
  id: string; taskId: string; source: "description" | "comment";
  uploaderId: string; filename: string; kind: "image" | "pdf" | "file";
  mimeType: string; size: number; createdAt: string;
  canDelete: boolean; // évalué pour l'appelant : auteur de l'envoi ou task.update en portée all
};
```

- `POST /api/tasks/:taskId/attachments` : multipart, champ texte `source` **avant** le champ fichier `file` (un seul fichier).
- `GET /api/attachments/:attachmentId` : octets, en-têtes ci-dessus ; 304 si `If-None-Match` correspond, **après** le contrôle d'accès.
- `DELETE /api/attachments/:attachmentId` → 204.
- Activité : `attachment_added`, `attachment_removed`, `data: { filename }`.

## Structure des fichiers

- `apps/api/src/attachments/` : `storage.ts` (interface, `createStorage(config)`), `disk-storage.ts`, `s3-storage.ts`, `file-type.ts` (détection, nom, disposition), `service.ts`, `routes.ts`, `garbage.ts` (purge), tests à côté.
- `packages/db/src/schema/content.ts` : tables `attachment` et `storage_garbage` ; migration générée + migration personnalisée pour le déclencheur.
- `apps/web/src/api/queries/attachments.ts` : requête de liste, envoi, suppression, file d'attente de 3.
- `apps/web/src/features/attachments/` : `attachments-context.tsx`, `attachments-section.tsx`, `image-lightbox.tsx`.
- `apps/web/src/components/rich-text/` : `attachment-image.ts(x)` (nœud restreint), `attachment-upload.ts` (collage / dépôt), modifications de `markdown.ts`, `rich-text-editor.tsx`, `rich-text.tsx`.

---

### Task 1: Pilotes de stockage et configuration (API)

**Files:**
- Create: `apps/api/src/attachments/{storage.ts,disk-storage.ts,s3-storage.ts,storage.test.ts,s3-storage.test.ts}`
- Modify: `apps/api/src/config.ts`, `apps/api/src/app.ts` (`AppDeps.storage?`), `apps/api/src/testing/context.ts`, `apps/api/src/openapi-dump.ts`, `.env.example`, `docker-compose.yml` (service `minio`), `apps/api/package.json`

**Interfaces:**
- Produces:
  - `Storage`, `StorageNotFoundError` (voir Contrats) ; `createStorage(config: Config): Storage`.
  - `Config` gagne : `STORAGE_DRIVER: "disk" | "s3"` (défaut `disk`), `STORAGE_DIR` (défaut `./data/attachments`), `ATTACHMENT_MAX_BYTES` (entier, défaut `26214400`), et `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` obligatoires seulement si `STORAGE_DRIVER=s3`, `S3_FORCE_PATH_STYLE` (booléen, défaut `false`).
  - `AppDeps.storage?: Storage` (défaut `createStorage(config)`), exposé en `app.deps.storage`. `createTestContext()` utilise un répertoire `mkdtemp` et renvoie `storageDir` ; il accepte `{ storage?: Storage }` pour les tests qui enveloppent le pilote.
- [ ] **Step 1: Failing tests** (`storage.test.ts`, mêmes cas pour les deux pilotes via `describe.each`, S3 contre un conteneur MinIO) :
  - `put` puis `get` relit les mêmes octets (fichier de 1 Mo aléatoire) ;
  - `get` d'une clé absente → `StorageNotFoundError` ;
  - `delete` puis `get` → `StorageNotFoundError` ; `delete` d'une clé absente ne rejette pas ;
  - un flux qui émet une erreur après 100 Ko → `put` rejette et `get(key)` → `StorageNotFoundError` (disque : aucun fichier, ni partiel ni temporaire, dans `STORAGE_DIR`).
  - `loadConfig` : `STORAGE_DRIVER=s3` sans `S3_BUCKET` → erreur ; sans variable de stockage → `disk`, `./data/attachments`, `26214400`.
- [ ] **Step 2: Run** `pnpm --filter @sp/api exec vitest run src/attachments src/config` → FAIL.
- [ ] **Step 3: Implement.** Disque : écriture dans un fichier temporaire du même répertoire puis `rename`, suppression du temporaire en cas d'erreur. S3 : `S3Client` avec `forcePathStyle`, envoi en flux de taille inconnue (multipart annulé en cas d'erreur). La clé ne contient jamais le nom d'origine. MinIO dans `docker-compose.yml` (ports hôte 59000/59001, `minio/minio server /data --console-address :9001`) ; `.env.example` documente les variables (disque par défaut).
- [ ] **Step 4: Run** → PASS ; `pnpm typecheck`, `pnpm run lint`.
- [ ] **Step 5: Commit** — `feat(api): attachment storage drivers`

---

### Task 2: Envoi, liste et lecture (API)

**Files:**
- Create: `apps/api/src/attachments/{file-type.ts,file-type.test.ts,service.ts,routes.ts,attachments.test.ts}`
- Modify: `packages/db/src/schema/content.ts` (+ migration), `apps/api/src/app.ts` (enregistre `@fastify/multipart` et les routes), `apps/api/src/http/access.ts` (`resolveProject` connaît `attachmentId`), `apps/api/src/activity/service.ts` (`ActivityType`), `apps/web/src/api/{openapi.json,schema.d.ts}`

**Interfaces:**
- Consumes: `Storage`, `app.deps.storage`, `Config.ATTACHMENT_MAX_BYTES` (tâche 1).
- Produces:
  - Table `attachment` (colonnes de la spec, `task_id → task on delete cascade`, `uploader_id → user`), index `(task_id, created_at)`.
  - `sniffType(head: Uint8Array, filename: string): { kind: "image" | "pdf" | "file"; mimeType: string } | "rejected"` — `head` = au plus les 16 premiers octets.
  - `sanitizeFilename(raw: string): string` — base du chemin (après le dernier `/` ou `\`), caractères de contrôle retirés, rogné, 255 caractères max ; vide → `"fichier"`.
  - `contentDisposition(kind, filename): string` — `inline` / `attachment` ; `filename="<ASCII, guillemets et \ remplacés par _>"; filename*=UTF-8''<encodeRFC5987>`.
  - `uploadAttachment(db, storage, m, taskId, source, file: { filename: string; stream: Readable }): Promise<AttachmentDto>` ; `listAttachments(db, m, taskId): Promise<AttachmentDto[]>` (du plus ancien au plus récent) ; `openAttachment(db, storage, attachmentId): Promise<{ row; stream }>`.
  - `AttachmentDto` (voir Contrats), activité `attachment_added`.
- [ ] **Step 1: Failing tests**
  - `file-type.test.ts` : signatures PNG, JPEG, GIF, WebP (`RIFF….WEBP`), PDF (`%PDF-`) ; `MZ` nommé `capture.png` → `rejected` ; PNG nommé `outil.exe` → `rejected` ; `<html>` nommé `capture.png` → `{ kind: "file", mimeType: "application/octet-stream" }` ; `<svg` → `file`. `sanitizeFilename` et `contentDisposition` : **Review Focus 4** (`../../etc/passwd` → `passwd` ; `a"b\r\nX-Injected: 1.png` → aucun `\r`, `\n` ni `"` non échappé dans l'en-tête ; 300 caractères → 255 ; `""` → `"fichier"` ; `capture été.png` → `filename*=UTF-8''capture%20%C3%A9t%C3%A9.png`).
  - `attachments.test.ts`, une ligne par ligne du tableau des droits. L'Éditeur intégré a `task.update` en portée `all` : les cas « les miennes » utilisent un rôle personnalisé `contributeur` (`task.update: "own"`, `comment.create: "all"`), inséré en base comme dans `apps/api/src/comments/comments.test.ts:332`.
    - contributeur, `source=description` sur sa tâche → 201, `canDelete: true`, activité `attachment_added { filename }` ; sur la tâche d'un autre → 403 ; `source=comment` sur la tâche d'un autre → 201 ;
    - lecteur sans `comment.create` → 403 pour `source=comment` ; rôle avec `comment.create` sans `task.update` → 201 pour `source=comment`, 403 pour `source=description` ;
    - `source` absent ou inconnu → 400 ; champ fichier absent → 400 ;
    - membre limité → `POST`, `GET` liste et `GET /api/attachments/:id` sur une tâche de `p2` → 404 ; tâche déplacée de `p1` vers `p2` → l'URL de sa pièce jointe passe de 200 à 404 pour lui ;
    - fichier de `ATTACHMENT_MAX_BYTES + 1` octets (config de test à 1 Mo) → 413, aucune ligne, `storageDir` vide ;
    - exécutable (signature ou extension) → 400, aucune ligne, `storageDir` vide ;
    - lecture d'une image : 200, corps identique, `Content-Type: image/png`, `Content-Disposition: inline; …`, `nosniff`, CSP `sandbox; default-src 'none'`, `Cache-Control: private, no-cache`, `ETag` ; même requête avec `If-None-Match` → 304 ; HTML déguisé → `application/octet-stream` + `attachment` (**Review Focus 2**) ;
    - **Review Focus 3** : membre retiré de l'espace, `If-None-Match` correct → 404 ;
    - liste : ordre d'envoi, `canDelete` faux pour un contributeur sur le fichier d'un autre, vrai pour un éditeur (`task.update` all) ;
    - sprint clos : envoi accepté (201).
    - **déplacement pendant l'envoi, entrelacement forcé** : membre limité à `p1` ; `holdTx` verrouille `p1` et `p2` (`lockProjects`) et passe la tâche dans `p2` sans valider ; son envoi démarre ; `waitsForLock` confirme qu'il attend ; `finish()` valide → l'envoi répond 404, aucune ligne, `storageDir` vide. Même test avec un membre qui voit `p2` → 201, ligne rattachée à la tâche.
    - **déplacement pendant l'écriture** : pilote enveloppé dont `put` passe la tâche dans `p2` (requête directe) avant de rendre la main → membre limité à `p1` : 404, aucune ligne, `storageDir` vide.
- [ ] **Step 2: Run** `pnpm --filter @sp/api exec vitest run src/attachments` → FAIL.
- [ ] **Step 3: Implement.** `@fastify/multipart` avec `limits.fileSize = ATTACHMENT_MAX_BYTES` et `files: 1` ; le dépassement fait échouer le flux pendant `put`, d'où 413 (`PAYLOAD_TOO_LARGE`, ajouter 413 à `ErrorStatus`). Lire les premiers octets pour `sniffType` avant d'écrire, puis écrire le flux complet (tête comprise) ; insérer la ligne et l'activité dans une transaction **après** `put`. La permission se tranche d'après `source` ; la route n'a que `requireProject()`. Le contrôle de la route précède l'écriture, qui peut durer : la transaction d'insertion le **refait sous verrou**, comme `deleteTask` — `lockTaskProjects(tx, [taskId])` (en cas de conflit « Task changed projects », recommencer, 3 essais au plus), relire la tâche (`projectId`, `authorId`), tâche absente ou `!canSeeProject(m, projectId)` → 404, permission de `source` → 403. Toute erreur après `put` (contrôle, clé étrangère, base) retire le fichier écrit (`storage.delete(key)`) avant de répondre. Lecture : `requireProject()` résout le projet depuis `attachmentId`, puis comparaison d'`If-None-Match`, puis flux avec `Content-Length = size`. `Range` : au choix de l'implémenteur (flux complet acceptable). Schéma OpenAPI du `POST` : `consumes: ["multipart/form-data"]`, réponse 201 `AttachmentDto`.
- [ ] **Step 4: Run** → PASS ; `pnpm api:types`, `pnpm typecheck`, `pnpm run lint`.
- [ ] **Step 5: Commit** — `feat(api): upload, list and serve attachments`

---

### Task 3: Suppression et corbeille du stockage (API)

**Files:**
- Create: `apps/api/src/attachments/{garbage.ts,deletion.test.ts}`, migration personnalisée `packages/db/migrations/000N_attachment_storage_garbage.sql` (`pnpm --filter @sp/db exec drizzle-kit generate --custom --name attachment_storage_garbage`)
- Modify: `packages/db/src/schema/content.ts` (`storage_garbage`), `apps/api/src/attachments/{service.ts,routes.ts}`, routes de suppression de tâche, projet et espace (`apps/api/src/{tasks,projects,workspaces}/routes.ts`), `apps/api/src/server.ts`, `apps/api/src/activity/service.ts`, types du front

**Interfaces:**
- Consumes: tâches 1 et 2.
- Produces:
  - Table `storage_garbage (storage_key text primary key, created_at timestamp default now())`.
  - Déclencheur `attachment_to_garbage` : `AFTER DELETE ON attachment FOR EACH ROW` → `insert into storage_garbage (storage_key) values (OLD.storage_key) on conflict do nothing`.
  - `purgeStorageGarbage(db: Db, storage: Storage, log: FastifyBaseLogger): Promise<void>` — pour chaque clé : `storage.delete`, puis suppression de la clé de la corbeille ; un échec est journalisé (`log.error`) et laisse la clé ; ne rejette jamais.
  - `deleteAttachment(db, m, attachmentId): Promise<void>` — autorisé si `m.userId === uploaderId` ou `m.grants["task.update"] === "all"`, sinon 403 ; activité `attachment_removed { filename }` dans la même transaction.
  - `DELETE /api/attachments/:attachmentId` → 204 ; cette route et les suppressions de tâche, projet et espace appellent `purgeStorageGarbage` **après** la réponse de leur service (transaction validée). `server.ts` la lance une fois au démarrage.
  - Envoi : une violation de clé étrangère (`23503`) à l'insertion → `storage.delete(key)` puis 404.
- [ ] **Step 1: Failing tests** (`deletion.test.ts`)
  - suppression par l'auteur de l'envoi → 204, `GET` → 404, `storageDir` vide, corbeille vide, activité `attachment_removed` ; par un contributeur (rôle personnalisé de la tâche 2) sur le fichier d'un autre → 403 ; par un éditeur → 204 ;
  - suppression de la tâche (avec une sous-tâche portant elle aussi une pièce jointe), du projet, de l'espace → les deux fichiers retirés de `storageDir`, corbeille vide ;
  - transaction de suppression annulée (`holdTx` qui supprime la tâche puis lève) → fichier toujours lisible, corbeille vide ;
  - purge en échec : pilote enveloppé dont `delete` rejette une fois → la requête de suppression répond quand même 204, la clé reste dans la corbeille ; la suppression suivante (autre fichier) purge les deux ;
  - **Review Focus 1, entrelacement forcé** : `holdTx` supprime la tâche sans valider ; un envoi sur cette tâche démarre ; `waitsForLock` confirme qu'il attend le verrou à l'insertion ; `finish()` valide la suppression → l'envoi répond 404, aucune ligne, `storageDir` vide ;
  - **Review Focus 1, ordre inverse** : pilote enveloppé dont `put` supprime la tâche (requête directe en base) avant de rendre la main → 404, aucune ligne, `storageDir` vide ;
  - **Review Focus 1, cascade après envoi validé** : envoi validé, puis `holdTx` qui supprime le projet et valide → le fichier part à la purge suivante (appelée par le test) ; aucune clé restante.
- [ ] **Step 2: Run** `pnpm --filter @sp/api exec vitest run src/attachments src/tasks src/projects src/workspaces` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS ; `pnpm api:types`, `pnpm typecheck`, `pnpm run lint`.
- [ ] **Step 5: Commit** — `feat(api): delete attachments and purge storage garbage`

---

### Task 4: Liste « Pièces jointes » et historique (front)

**Files:**
- Create: `apps/web/src/api/queries/attachments.ts` (+ test), `apps/web/src/features/attachments/{attachments-context.tsx,attachments-section.tsx,attachments-section.test.tsx,image-lightbox.tsx}`
- Modify: `apps/web/src/features/tasks/task-panel.tsx`, `apps/web/src/features/tasks/activity-list.tsx` (+ test), `apps/web/src/i18n/{fr-FR,en-US}.json`

**Interfaces:**
- Consumes: routes des tâches 2 et 3, `AttachmentDto` via `schema.d.ts`.
- Produces:
  - `attachmentsQuery(taskId)` — clé `["tasks", taskId, "attachments"]`.
  - `uploadAttachment(taskId: string, source: "description" | "comment", file: File): Promise<AttachmentDto>` — `fetch` + `FormData` (`source` puis `file`), au plus 3 en cours dans toute l'application (file d'attente du module) ; échec → `ApiError(status, detail)`.
  - `useAttachmentMutations(taskId)` — `upload(source, file)` et `remove(id)` ; à la réussite, invalide la liste et l'historique de la tâche.
  - `attachmentUrl(id: string): string` → `/api/attachments/${id}`.
  - `AttachmentsContext` / `<AttachmentsProvider taskId workspaceId>` / `useAttachments()` → `{ byId: Map<string, AttachmentDto> | undefined; upload?: (source, file) => Promise<AttachmentDto>; uploadSource?: "description" | "comment"; openImage(id: string): void }`. `upload` absent si l'appelant ne peut pas joindre à cet endroit. Le panneau fournit le contexte au-dessus de la description, de la section et des commentaires ; chaque éditeur le spécialise avec sa `uploadSource` (`<AttachmentsSource value="comment">`).
  - `<ImageLightbox>` : plein écran, fond assombri, Échap ou clic ferme, lien « Ouvrir l'original » (nouvel onglet).
  - `<AttachmentsSection />` sous la description.
- [ ] **Step 1: Failing tests**
  - file d'attente : 5 envois lancés → jamais plus de 3 requêtes en cours (handler MSW qui retient les réponses), les 5 se terminent ;
  - envoi en erreur → `ApiError` avec le statut (413, 400) ;
  - section : titre « Pièces jointes (2) », repliée par défaut ; dépliée, une ligne par fichier dans l'ordre reçu avec nom, taille (`340 Ko`), origine, auteur, date relative ; absente si 0 fichier et pas de `task.update` ; clic sur une image → plein écran, Échap le ferme ; bouton de suppression seulement si `canDelete`, confirmation « Supprimer capture.png ? » → `DELETE`, la ligne disparaît ; « Joindre un fichier » (sélecteur) → `POST` avec `source=description`, absent sans `task.update` (portée évaluée sur l'auteur de la tâche) ;
  - historique : `attachment_added` → « Olivia a joint capture.png », `attachment_removed` → « Olivia a supprimé la pièce jointe capture.png » (fr et en).
- [ ] **Step 2: Run** `pnpm --filter @sp/web exec vitest run src/api/queries src/features/attachments src/features/tasks` → FAIL.
- [ ] **Step 3: Implement** (la liste est chargée à l'ouverture du panneau, même section repliée).
- [ ] **Step 4: Run** → PASS ; `pnpm typecheck`, `pnpm run lint`.
- [ ] **Step 5: Commit** — `feat(web): task attachments list`

---

### Task 5: Pièces jointes dans le texte riche (rendu)

**Files:**
- Create: `apps/web/src/components/rich-text/attachment-image.tsx`, `apps/web/src/components/rich-text/attachments.test.tsx`
- Modify: `apps/web/src/components/rich-text/{markdown.ts,rich-text.tsx}`, `markdown.ts` tests existants, `apps/web/package.json`, i18n

**Interfaces:**
- Consumes: `useAttachments()`, `attachmentUrl` (tâche 4).
- Produces:
  - `attachmentIdFromHref(href: string): string | null` dans `markdown.ts` — l'identifiant si `href` vaut exactement `/api/attachments/<[a-z0-9]+>`, sinon `null`.
  - `safeHref` accepte en plus un `href` pour lequel `attachmentIdFromHref` n'est pas `null`.
  - Nœud `attachmentImage` (dans `richTextExtensions`) : créé depuis le Markdown seulement si `attachmentIdFromHref(src) !== null` ; sérialisé en `![alt](/api/attachments/{id})`. Vue : image plafonnée à la largeur du texte, clic → `openImage(id)` ; identifiant absent de `byId` (liste chargée) ou chargement en erreur → encart « Fichier supprimé ».
  - Lien de pièce jointe : icône de fichier, texte du lien, taille lue dans `byId` (omise si liste non chargée) ; absent de `byId` → encart « Fichier supprimé ».
- [ ] **Step 1: Failing tests**
  - `![capture.png](/api/attachments/abc123)` avec `byId` contenant `abc123` → un `img` `src="/api/attachments/abc123"` `alt="capture.png"` ; clic → plein écran ;
  - **Review Focus 5** : `![x](https://ex.fr/p.png)`, `![x](/api/attachments/../users)`, `![x](/api/attachments/ABC)`, `![x](javascript:alert(1))` → aucun `img` ; le Markdown relu par l'éditeur ne contient pas d'image ;
  - aller-retour : Markdown avec image et lien de pièce jointe → `getMarkdown()` identique ;
  - `[devis.pdf](/api/attachments/abc124)` → lien `href="/api/attachments/abc124"`, nouvel onglet, texte « devis.pdf » et « 340 Ko » ;
  - identifiant absent de `byId` → « Fichier supprimé » pour l'image et pour le lien ; `byId` non chargé → image rendue, taille absente ; image en erreur de chargement → « Fichier supprimé » ;
  - `attachmentIdFromHref` : cas valides et invalides ci-dessus ; `safeHref("/api/attachments/abc")` non nul, `safeHref("/api/other")` nul ;
  - les tests XSS existants (`<img src=x onerror=…>`) restent verts.
- [ ] **Step 2: Run** `pnpm --filter @sp/web exec vitest run src/components/rich-text` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS ; `pnpm typecheck`, `pnpm run lint`.
- [ ] **Step 5: Commit** — `feat(web): render attachments in rich text`

---

### Task 6: Coller ou déposer un fichier dans l'éditeur

**Files:**
- Create: `apps/web/src/components/rich-text/attachment-upload.ts`, tests dans `apps/web/src/components/rich-text/attachment-upload.test.tsx`
- Modify: `apps/web/src/components/rich-text/rich-text-editor.tsx`, `apps/web/src/features/tasks/{task-panel.tsx,comments.tsx}` (+ tests), i18n

**Interfaces:**
- Consumes: `useAttachments()` (tâche 4), nœud `attachmentImage` et liens de pièces jointes (tâche 5).
- Produces:
  - Extension `AttachmentUpload` : collage ou dépôt de fichiers (`clipboardData.files`, `dataTransfer.files`) quand `useAttachments().upload` existe ; sinon le comportement actuel. Un emplacement « Envoi de {{name}}… » par fichier à la position d'insertion, jamais présent dans `getMarkdown()` ; réussite → image (`kind === "image"`) ou lien `[nom](/api/attachments/{id})` à la place de l'emplacement, même si le texte a bougé autour ; échec → emplacement retiré et message (toast) : 413 « Le fichier dépasse 25 Mo », 400 « Ce type de fichier n'est pas accepté », autre « L'envoi a échoué ».
  - `RichTextEditor` lit le contexte ; la description utilise `uploadSource="description"`, la zone « Écrire un commentaire » et la modification d'un commentaire `uploadSource="comment"`.
- [ ] **Step 1: Failing tests**
  - coller une image PNG dans la description → `POST` avec `source=description`, emplacement visible pendant l'envoi, puis `img` à cet endroit ; `getMarkdown()` pendant l'envoi ne contient pas l'emplacement ; après → contient `![capture.png](/api/attachments/<id>)` ;
  - déposer un PDF dans un commentaire → `POST` avec `source=comment`, lien `[devis.pdf](/api/attachments/<id>)` ; envoyer le commentaire → corps qui contient ce lien ;
  - déposer 2 fichiers → deux emplacements, deux insertions dans l'ordre du dépôt ;
  - texte tapé avant l'emplacement pendant l'envoi → l'image remplace bien l'emplacement (pas une position figée) ;
  - réponse 413 → emplacement retiré, texte autour intact, message « Le fichier dépasse 25 Mo » ; 400 → « Ce type de fichier n'est pas accepté » ;
  - utilisateur sans droit d'envoi (pas de `upload` dans le contexte) → aucun `POST`.
- [ ] **Step 2: Run** `pnpm --filter @sp/web exec vitest run src/components/rich-text src/features/tasks` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS ; `pnpm typecheck`, `pnpm run lint`.
- [ ] **Step 5: Commit** — `feat(web): paste and drop attachments in rich text`

---

### Task 7: Vérification dans le navigateur

Exécutée par l'agent principal, serveurs de dev lancés (pilote disque, puis un passage avec `STORAGE_DRIVER=s3` sur le MinIO du compose), clair et sombre, fr et en, 1365 px et 390 px.

**Files:** Create: `docs/e2e/2026-12-20-pieces-jointes.md` (+ captures `docs/e2e/img/pj-*.png`)

- [ ] **Step 1:** Coller une vraie capture dans une description et dans un commentaire : emplacement, image, plein écran.
- [ ] **Step 2:** Joindre un PDF (dépôt et bouton de la liste), l'ouvrir dans un nouvel onglet. Vérifier que la visionneuse de Chrome l'affiche avec `Content-Security-Policy: sandbox` ; si elle est bloquée, retirer `sandbox` pour le seul type `pdf` (garder `default-src 'none'`), avec un test d'API qui le fige, et le noter dans le compte rendu.
- [ ] **Step 3:** Supprimer une image référencée dans la description → « Fichier supprimé » ; l'historique montre l'ajout et la suppression.
- [ ] **Step 4:** Membre limité à un autre projet : ouvrir l'URL d'une pièce jointe copiée → 404. Fichier de plus de 25 Mo et `.exe` → messages d'erreur.
- [ ] **Step 5:** Pilote S3 : mêmes étapes 1 et 3 ; l'objet apparaît puis disparaît dans la console MinIO.
- [ ] **Step 6:** Tout écart → test qui échoue, correction, scénario rejoué. **Commit** — `docs: visual check of attachments`

---

### Task 8: Tests de mutation

Même méthode que les plans précédents (`docs/tests-mutation/README.md`).

- [ ] **Step 1:** Ajouter les lots `api-attachments` (`src/attachments/{file-type,service,garbage,disk-storage}.ts`) et `web-attachments` (`src/api/queries/attachments.ts`, `src/components/rich-text/{markdown.ts,attachment-upload.ts}`).
- [ ] **Step 2:** Mesurer, trier les survivants (test qui tue, `equivalents.md`, `to-decide.md`), re-mesurer jusqu'aux cibles (90 % API, 80 % web).
- [ ] **Step 3: Commit** — `test: harden attachment suites with mutation testing`
