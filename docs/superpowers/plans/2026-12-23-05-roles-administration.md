# Plan 5 — Rôles personnalisés et administration

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Composer des rôles par espace sans élévation de droits possible, administrer les espaces et les comptes depuis une console super-admin, réinitialiser un mot de passe par e-mail, enregistrer la langue dans le profil.

**Architecture:** Toute écriture de rôle, de membre ou d'invitation passe par un verrou d'espace unique, sous lequel l'acteur est relu puis jugé par une fonction `covers` partagée (`packages/permissions`). Deux domaines d'API nouveaux : `roles/` et `admin/`. better-auth garde l'authentification ; la désactivation est contrôlée par notre code (création de session et `requireSession`). Côté front : une page de réglages d'espace, une console, deux pages publiques.

**Tech Stack:** celle du plan 4, aucune dépendance nouvelle.

**Spec:** `docs/superpowers/specs/2026-12-23-roles-administration-design.md`.

## Global Constraints

- Toutes les contraintes des plans 1 à 4 s'appliquent (TDD, jetons de thème, aucune chaîne en dur, mêmes clés en fr-FR et en-US, `pnpm api:types` et `pnpm typecheck` verts à chaque tâche d'API, migrations générées par drizzle-kit).
- Ressource hors de portée → 404 ; action non permise sur une ressource visible → 403. Corps d'erreur `{ "error": { "code", "message" } }`, sauf `/api/auth/*`.
- Plafond : `covers(droits de l'acteur, droits visés)`, sinon 403. `all` couvre `own`. Un super-admin a les droits du propriétaire.
- `workspace.delete` n'est accordable à aucun rôle (400). Le rôle `owner` n'est ni modifiable, ni supprimable, ni attribuable hors transfert.
- Rôles intégrés : droits modifiables sauf `owner`, jamais renommés ni supprimés (400).
- Écrire un rôle demande `role.manage` et l'accès à tous les projets (sinon 403).
- Aucun e-mail n'est envoyé en tenant un verrou ou une transaction ouverte.
- Une réponse à un non-admin ne contient jamais l'e-mail d'un autre membre.

## Review Focus

1. **Contrôle et écriture sur le même état** : l'acteur, le rôle visé et la cible sont relus sous le verrou d'espace. Un acteur rétrogradé, un rôle renforcé ou un destinataire retiré pendant l'attente du verrou font échouer l'opération. Tests avec `holdTx` / `waitsForLock` (tâches 1 et 2).
2. **Espace toujours avec exactement un propriétaire** après deux transferts simultanés, ou un transfert et un retrait simultanés (tâche 1).
3. **Suppression d'un rôle pendant une acceptation d'invitation** : ni 500, ni bascule silencieuse vers Lecteur (tâche 2).
4. **Compte désactivé avec un cookie encore valide**, y compris si une session naît pendant la désactivation (tâche 3).
5. **Page « mot de passe oublié » muette** : même statut, même corps pour un compte connu, inconnu, désactivé, limité par le délai, ou avec un SMTP en panne ou lent (tâche 4).

---

## Contrats partagés

```ts
// packages/permissions
export function covers(actor: Grants, target: Grants): boolean;
/** Droits qu'un rôle peut porter : tout le catalogue sauf `workspace.delete`. */
export const GRANTABLE: readonly Permission[];

// apps/api/src/workspaces/lock.ts
/** Prend le verrou d'espace (`for no key update`), relit l'appartenance de l'acteur ;
 *  404 s'il n'est plus membre, 403 s'il n'a plus `permission`. */
export async function lockWorkspaceAs(
  tx: Tx, actorId: string, workspaceId: string, permission?: Permission,
): Promise<Membership>;

// GET /api/workspaces/:workspaceId/roles
type RoleDto = {
  key: string; name: string; builtIn: boolean; grants: Record<string, "all" | "own">;
  memberCount: number; pendingInvitationCount: number; // expirées comprises
  canAssign: boolean; canEdit: boolean; // calculés pour l'appelant
};
// POST   .../roles            { name, grants }              → 201 RoleDto
// PATCH  .../roles/:roleKey   { name?, grants? }            → 200 RoleDto
// DELETE .../roles/:roleKey?replacementKey=…                → 204 ; 409 si utilisé sans remplacement

// GET /api/admin/workspaces
type AdminWorkspaceDto = {
  id: string; name: string; createdAt: string; memberCount: number; projectCount: number;
  owner: { userId: string; name: string; email: string; disabled: boolean } | null;
  pendingOwnerEmail: string | null;
};
// GET /api/admin/users
type AdminUserDto = {
  id: string; name: string; email: string; isSuperAdmin: boolean; disabled: boolean;
  createdAt: string;
  workspaces: { id: string; name: string; roleKey: string; roleName: string }[];
};
// PATCH /api/admin/users/:userId { disabled?: boolean; isSuperAdmin?: boolean } → 200 AdminUserDto
// POST  /api/admin/users/:userId/password-reset → 204 ; 409 si désactivé ; 502 MAIL_FAILED

// GET /api/me gagne `locale: "fr-FR" | "en-US" | null` ; PATCH /api/me { locale } → 200, même corps
// POST /api/invitations/:token/accept accepte `locale` en plus
// Membres, invitations en attente et espaces gagnent `roleName` ; les membres gagnent `disabled`
```

- Page publique : `POST /api/auth/request-password-reset { email }` (better-auth), puis `POST /api/auth/reset-password { token, newPassword }`. Lien envoyé : `${APP_URL}/reset-password/${token}`.
- Connexion d'un compte désactivé avec le bon mot de passe : 403, `code: "ACCOUNT_DISABLED"`.

## Structure des fichiers

- `packages/permissions/src/covers.ts` ; `packages/db/src/schema/{auth,workspace}.ts` et migrations.
- `apps/api/src/workspaces/lock.ts`, `apps/api/src/roles/{service,routes}.ts`, `apps/api/src/admin/{service,routes}.ts`, `apps/api/src/auth/password-reset.ts`, `apps/api/src/mails.ts` ; tests à côté.
- `apps/web/src/api/queries/{roles,admin}.ts`, `features/settings/workspace-*.tsx`, `features/roles/`, `features/admin/`, `features/auth/{forgot-password,reset-password}-page.tsx`.

---

### Task 1: Plafond et verrou d'espace (API)

**Files:**
- Create: `packages/permissions/src/covers.ts` (+ test), `apps/api/src/workspaces/lock.ts`, `apps/api/src/workspaces/ceiling.test.ts`
- Modify: `packages/permissions/src/index.ts`, `apps/api/src/workspaces/{service,routes}.ts`, `apps/api/src/invitations/{service,routes}.ts`, `packages/db/src/schema/workspace.ts` (+ migration : `invitation.claimed_at timestamp null`)

**Interfaces:** Produces `covers`, `GRANTABLE`, `lockWorkspaceAs` (Contrats).

- [ ] **Step 1: Failing tests**
  - `covers` : ensemble vide couvert par tout ; `all` couvre `own` et `all` ; `own` couvre `own`, pas `all` ; droit absent → faux ; propriétaire couvre administrateur, l'inverse est faux ; administrateur couvre administrateur.
  - Rôle inséré en base `gestionnaire` (`member.update`, `member.invite`, `member.remove`, tous les droits de l'Éditeur). Son porteur : nomme un Éditeur Lecteur et l'inverse → 204 ; nomme quelqu'un Administrateur → 403 ; modifie le rôle, l'accès, ou retire un Administrateur → 403 ; invite un Administrateur → 403, un Lecteur → 201 ; annule ou renvoie une invitation Administrateur → 403. Chaque refus laisse la base inchangée et n'envoie aucun e-mail. Un rôle avec `task.update: "own"` ne peut attribuer un rôle avec `task.update: "all"`.
  - Un administrateur continue de gérer un administrateur ; un super-admin non membre gère tout sauf l'appartenance du propriétaire.
  - Membre limité : renvoyer une invitation hors de son périmètre → 403 (aujourd'hui accepté) ; dans son périmètre → 204.
  - **Review Focus 1** : verrou tenu ; `updateMember` attend ; l'acteur est rétrogradé en Lecteur dans la transaction qui tient le verrou → 403, cible inchangée. Même schéma avec le rôle visé renforcé au-delà du plafond → 403.
  - **Review Focus 2** : transfert en attente du verrou pendant que le destinataire est retiré → 404, l'ancien propriétaire le reste ; deux transferts simultanés du même propriétaire → un 204, un 403, exactement un `owner` ; le super-admin peut toujours transférer.
  - Acceptation : deux acceptations simultanées → une réussite, un 410, un seul membre ; annulation pendant une acceptation en cours (réservée, pas encore membre) → 410, aucun compte orphelin ; échec après réservation → le lien reste utilisable ; `accepted_at` n'est posé qu'avec l'appartenance.
- [ ] **Step 2: Run** `pnpm --filter @sp/permissions test` et `pnpm --filter @sp/api exec vitest run src/workspaces src/invitations` → FAIL.
- [ ] **Step 3: Implement.**
  - `updateMember`, `removeMember`, `transferOwnership`, `createInvitation` (avec acteur), `resendInvitation`, `revokeInvitation` : une transaction, `lockWorkspaceAs` d'abord, puis toutes les lectures de décision, puis l'écriture. E-mails après validation. Le contrôle du `preHandler` reste (réponse rapide), celui sous verrou fait foi.
  - `transferOwnership` reçoit l'acteur : propriétaire (`roleKey === "owner"`) ou super-admin, relu sous le verrou ; destinataire relu sous le verrou. La promotion vérifie qu'elle a touché une ligne.
  - Acceptation : la réservation atomique pose `claimed_at` (condition : ni acceptée, ni annulée, ni réservée, non expirée) ; la création du compte reste hors transaction ; la transaction finale prend le verrou d'espace, relit l'invitation (rôle et projets actuels, toujours non annulée), insère le membre et pose `accepted_at`. En cas d'échec : compte créé supprimé, `claimed_at` remis à vide. Renvoyer une invitation remet `claimed_at` à vide. Aucune connexion du pool n'est retenue pendant la création du compte.
- [ ] **Step 4: Run** → PASS, puis `pnpm --filter @sp/api test`, `pnpm typecheck`, `pnpm run lint`.
- [ ] **Step 5: Commit** — `feat(api): members and invitations bounded by the actor's own rights`

---

### Task 2: Rôles personnalisés (API)

**Files:**
- Create: `apps/api/src/roles/{service,routes,roles.test}.ts`
- Modify: `packages/db/src/schema/workspace.ts` (+ migration : index unique `role_workspace_name_unique` sur `(workspace_id, lower(name))`), `apps/api/src/app.ts`, `apps/api/src/workspaces/{service,routes}.ts` et `apps/api/src/invitations/{service,routes}.ts` (`roleName`), `apps/web/src/api/{openapi.json,schema.d.ts}`

**Interfaces:** Consumes la tâche 1. Produces les routes `roles` et `roleName` (Contrats).

- [ ] **Step 1: Failing tests**
  - Liste : 200 avec `role.manage`, `member.invite` ou `member.update`, 403 sinon, 404 non-membre ; intégrés d'abord (propriétaire, administrateur, éditeur, lecteur), puis personnalisés par nom ; compteurs exacts, une invitation expirée compte comme en attente, acceptée ou annulée non ; `canAssign` faux pour `owner` et pour un rôle non couvert ; `canEdit` faux pour `owner`, pour son propre rôle, pour un rôle non couvert et pour un membre limité.
  - Création : « Client demandeur » (`task.create_backlog: all`, `task.update: own`, `task.delete: own`, `comment.create: all`, `comment.update: own`, `comment.delete: own`) → 201 ; son porteur crée dans le backlog, modifie sa tâche, reçoit 403 sur celle d'un autre et sur la création dans un sprint. Nom vide ou de 51 caractères → 400 ; nom pris, casse différente, ou nom d'un rôle intégré → 409 ; `workspace.delete`, droit inconnu, `own` sur `sprint.start` → 400 ; droit que l'acteur n'a pas → 403 ; membre limité → 403.
  - Modification : renommer et changer les droits, effet à la requête suivante du porteur ; droits d'un rôle intégré → 200 ; renommer un intégré → 400 ; `owner` → 400 ; son propre rôle → 400 (un super-admin membre peut) ; rôle actuel non couvert, même pour le réduire → 403 ; rôle d'un autre espace → 404.
  - Suppression : intégré → 400 ; inutilisé → 204 ; utilisé par un membre, ou par la seule invitation expirée, sans remplacement → 409, rien ne change ; avec remplacement → membres et invitations transférés ; remplacement `owner` ou lui-même → 400, inconnu → 400, non couvert → 403. Invitation acceptée seule → 204 et elle passe à `reader`. Une invitation expirée transférée, renvoyée puis acceptée donne le rôle de remplacement.
  - **Review Focus 1 et 3** : attribution d'un rôle en attente du verrou pendant sa suppression → 400 `Unknown role` ; suppression entre la réservation d'une invitation et l'appartenance → sans remplacement 409, avec remplacement la personne entre avec lui.
- [ ] **Step 2: Run** `pnpm --filter @sp/api exec vitest run src/roles` → FAIL.
- [ ] **Step 3: Implement** sous `lockWorkspaceAs(…, "role.manage")`. Clé d'un rôle personnalisé : `createId()`. Violation d'unicité → 409. Aucune activité de tâche à écrire.
- [ ] **Step 4: Run** → PASS ; `pnpm api:types` ; suite API, typecheck, lint.
- [ ] **Step 5: Commit** — `feat(api): custom roles`

---

### Task 3: Console et comptes désactivés (API)

**Files:**
- Create: `apps/api/src/admin/{service,routes,admin.test}.ts`, `apps/api/src/auth/disabled.test.ts`
- Modify: `packages/db/src/schema/auth.ts` (+ migration : `user.disabled_at timestamp null`), `apps/api/src/auth/auth.ts`, `apps/api/src/http/auth-hooks.ts`, `apps/api/src/invitations/service.ts`, `apps/api/src/workspaces/service.ts`, `apps/api/src/tasks/service.ts`, `apps/api/src/app.ts`, types du front

**Interfaces:** Produces `GET /api/admin/workspaces`, `GET` et `PATCH /api/admin/users`, `requireSuperAdmin`, `disabled` sur les membres (Contrats).

- [ ] **Step 1: Failing tests**
  - `/api/admin/*` : 401 sans session, 403 pour un propriétaire d'espace, 200 pour un super-admin. Contenu exact des deux listes, dont un espace à propriétaire seulement invité (`owner: null`, `pendingOwnerEmail`), et un utilisateur sans espace.
  - Désactiver : sessions supprimées, l'ancien cookie reçoit 401 sur `/api/me` ; connexion avec le bon mot de passe → 403 `ACCOUNT_DISABLED`, avec un mauvais → même réponse que d'habitude ; une session insérée après la désactivation ne donne accès à rien (**Review Focus 4**), ni à l'acceptation d'une invitation ; réactiver → reconnexion possible, appartenances et rôles intacts.
  - Assignation : à un désactivé → 400 (création, sous-tâche, modification) ; modifier le titre, déplacer dans le board ou vers un autre projet accessible une tâche qui lui est déjà assignée → l'assigné reste.
  - Membres : `disabled` vrai pour lui ; on peut le retirer. Transfert de propriété vers lui → 400 ; création d'espace avec son e-mail → 400, aucun espace créé.
  - Super-admins : nommer, retirer ; sur soi-même, désactiver ou se retirer → 400 ; nommer un désactivé → 409 ; désactiver un super-admin garde son titre, et un super-admin désactivé ne compte pas comme actif. Retraits croisés simultanés, puis retrait contre désactivation : exactement un aboutit, l'autre 403, il reste un super-admin actif. Utilisateur inconnu → 404. `PATCH` vide → 400.
  - `POST /api/auth/update-user` avec `disabledAt` ou `isSuperAdmin` ne change rien.
- [ ] **Step 2: Run** `pnpm --filter @sp/api exec vitest run src/admin src/auth` → FAIL.
- [ ] **Step 3: Implement.** `disabledAt` en `additionalFields` (`input: false`) ; `databaseHooks.session.create.before` refuse un compte désactivé ; une seule fonction renvoie la session active d'une requête, utilisée par `requireSession` et par l'acceptation d'invitation. `PATCH` : une transaction qui verrouille les lignes des super-admins et de la cible dans l'ordre des `id`, puis revérifie que l'acteur est un super-admin actif. Requêtes de liste en nombre constant, pas une par ligne.
- [ ] **Step 4: Run** → PASS ; `pnpm api:types` ; suite API, typecheck, lint.
- [ ] **Step 5: Commit** — `feat(api): super-admin console and disabled accounts`

---

### Task 4: Mot de passe, langue et e-mails (API)

**Files:**
- Create: `apps/api/src/mails.ts` (+ test), `apps/api/src/auth/password-reset.ts` (+ test)
- Modify: `packages/db/src/schema/auth.ts` (+ migration : `user.locale text null`, `user.password_reset_sent_at timestamp null`), `apps/api/src/auth/{auth,routes}.ts`, `apps/api/src/invitations/{service,routes}.ts`, `apps/api/src/admin/routes.ts`, `apps/api/src/errors.ts` (`MAIL_FAILED`, 502), `apps/api/src/app.ts`, types du front

**Interfaces:** Produces `POST /api/admin/users/:userId/password-reset`, `PATCH /api/me`, `locale`, les routes publiques better-auth (Contrats).

- [ ] **Step 1: Failing tests**
  - **Review Focus 5** : statut et corps identiques pour connu, inconnu, désactivé, deuxième demande dans les deux minutes, mailer qui rejette, mailer qui ne répond jamais (la réponse HTTP arrive quand même). E-mail envoyé dans le premier cas seulement ; échec d'envoi journalisé, sans adresse ni jeton. Deux demandes simultanées → un seul e-mail. Après deux minutes → un nouveau.
  - Lien `${APP_URL}/reset-password/<token>` ; `reset-password` change le mot de passe, ferme les sessions existantes, ne sert qu'une fois ; expiré après une heure ; le jeton n'apparaît pas en clair dans `verification` ; mot de passe de 7 caractères → refusé ; un compte désactivé reste désactivé.
  - Console : 204 et e-mail, sans le délai de deux minutes ; désactivé → 409 ; mailer en panne → 502 `MAIL_FAILED` ; la réponse ne contient jamais le lien ; 403 pour un non super-admin.
  - `PATCH /api/me` : `fr-FR` et `en-US` → 200 et relus par `GET` ; autre valeur → 400. Accepter une invitation avec `locale` l'enregistre pour un compte créé, sans toucher un compte existant.
  - E-mails : invitation et réinitialisation, sujet, texte et HTML dans les deux langues, noms échappés en HTML. Langue de l'invitation : celle du destinataire s'il a un compte et une langue ; sinon celle de l'invitant ; sinon `fr-FR`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.** `sendResetPassword` de better-auth lance le travail sans l'attendre : `update user set password_reset_sent_at = now() where … disabled_at is null and (vide ou plus de deux minutes) returning`, puis e-mail. `revokeSessionsOnPasswordReset: true`, `resetPasswordTokenExpiresIn: 3600`, identifiants de vérification stockés hachés (`verification.storeIdentifier`). La console émet le même jeton par une fonction partagée et attend l'envoi. `mails.ts` : fonctions pures `(locale, données) → { subject, text, html }`.
- [ ] **Step 4: Run** → PASS ; `pnpm api:types` ; suite API, typecheck, lint.
- [ ] **Step 5: Commit** — `feat(api): password reset, profile language and translated e-mails`

---

### Task 5: Réglages de l'espace et éditeur de rôles (front)

**Files:**
- Create: `apps/web/src/api/queries/roles.ts`, `apps/web/src/features/settings/workspace-settings-page.tsx`, `apps/web/src/features/settings/workspace-general.tsx`, `apps/web/src/features/roles/{roles-section,role-editor,permission-groups}.tsx` (+ tests)
- Modify: `router.tsx`, `features/shell/{app-sidebar,top-bar,workspace-switcher}.tsx`, `features/members/{role-select,member-row,invite-form,pending-invitations}.tsx`, `features/workspaces/workspace-list-page.tsx`, i18n

**Interfaces:** Consumes les routes de la tâche 2, `PATCH`/`DELETE /api/workspaces/:id`, `POST …/transfer-ownership`.

- [ ] **Step 1: Failing tests**
  - Entrée « Réglages » visible avec `workspace.update`, `role.manage` ou la propriété ; sinon absente, et l'URL directe affiche « introuvable ». Chaque section suit son propre droit.
  - Général : renommer (les listes d'espaces se mettent à jour) ; transfert réservé au propriétaire et au super-admin, membres désactivés absents du choix, confirmation, droits rechargés ; suppression active seulement quand le nom saisi est exact, puis retour à la liste des espaces.
  - Rôles : liste, badge « Intégré », nombre de membres ; `canEdit` faux → éditeur en lecture seule. Création en partant d'un rôle ; case pour un droit simple, « Non / Les siennes / Toutes » pour les cinq à portée ; droit que l'acteur n'a pas → désactivé avec explication ; `workspace.delete` jamais proposé ; corps envoyé exact ; 409 → « Ce nom est déjà utilisé » ; nombre de membres rappelé à l'enregistrement.
  - Test exhaustif : chaque `GRANTABLE` apparaît une fois dans l'éditeur et a un libellé dans les deux langues.
  - Suppression : utilisé → choix du remplacement obligatoire parmi les `canAssign`, avec les deux compteurs ; inutilisé → simple confirmation.
  - `RoleSelect` propose les rôles `canAssign`, personnalisés compris ; nom d'un rôle personnalisé affiché partout (membres, invitations, sélecteur et liste d'espaces) par `roleName`, nom d'un intégré traduit, par une seule fonction.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** (modèle : `labels-page.tsx`). Après une modification de rôle, invalider rôles, membres, invitations et droits de l'espace. Utilisable à 390 px et au clavier.
- [ ] **Step 4: Run** `pnpm --filter @sp/web test`, typecheck, lint → PASS.
- [ ] **Step 5: Commit** — `feat(web): workspace settings and role editor`

---

### Task 6: Console super-admin et comptes désactivés (front)

**Files:**
- Create: `apps/web/src/api/queries/admin.ts`, `apps/web/src/features/admin/{admin-page,admin-workspaces,admin-users}.tsx` (+ tests)
- Modify: `router.tsx`, `features/shell/{user-menu,top-bar}.tsx`, `features/members/member-row.tsx`, `features/tasks/task-panel.tsx`, `features/list/list-view.tsx`, i18n

- [ ] **Step 1: Failing tests**
  - Lien « Administration » dans le menu utilisateur du seul super-admin ; `/admin` renvoie un autre utilisateur à `/` sans appeler `/api/admin/*`.
  - Espaces : colonnes de la spec, « Invitation en attente » avec l'adresse, propriétaire désactivé signalé avec lien vers les réglages, recherche par nom, création par la fenêtre existante.
  - Utilisateurs : recherche par nom ou e-mail sans tenir compte de la casse ni des accents ; actions avec confirmation ; sur sa propre ligne, ni désactivation ni retrait ; la confirmation de désactivation liste les espaces dont il est propriétaire ; lien indisponible pour un désactivé ; 502 → message propre à la panne d'envoi.
  - Membre désactivé : mention « Désactivé » dans la page des membres, le panneau de tâche et la liste ; absent des choix d'assignation sauf s'il est déjà l'assigné.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement. Step 4: Run** → PASS, typecheck, lint.
- [ ] **Step 5: Commit** — `feat(web): super-admin console`

---

### Task 7: Mot de passe oublié et langue du profil (front)

**Files:**
- Create: `apps/web/src/features/auth/{forgot-password-page,reset-password-page}.tsx` (+ tests), `apps/web/src/features/auth/use-profile-language.ts`
- Modify: `router.tsx`, `features/auth/{auth-client,sign-in-form,login-page,accept-invitation-page}.tsx|ts`, `features/shell/{user-menu,app-shell}.tsx`, `i18n/`

- [ ] **Step 1: Failing tests**
  - « Mot de passe oublié ? » mène à `/forgot-password`, e-mail déjà saisi repris ; même message quelle que soit l'adresse ; panne réseau → erreur, saisie conservée.
  - `/reset-password/$token` : deux saisies identiques, 8 caractères au moins ; réussite → connexion avec message ; jeton invalide ou expiré → explication et lien pour en redemander un.
  - Connexion refusée par `ACCOUNT_DISABLED` → « Ce compte est désactivé », distinct des identifiants invalides.
  - Langue : le profil l'emporte au chargement et à la connexion ; profil vide → langue du navigateur, rien n'est écrit ; le menu écrit dans le profil et le navigateur, et l'interface change même si l'enregistrement échoue (message d'erreur). Le menu gagne toujours sur une réponse `/api/me` plus ancienne. L'acceptation d'une invitation envoie la langue affichée.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement. Step 4: Run** → PASS, typecheck, lint.
- [ ] **Step 5: Commit** — `feat(web): forgotten password and profile language`

---

### Task 8: Vérification dans le navigateur

Exécutée par l'agent principal, serveurs de dev lancés, clair et sombre, fr et en, 1365 px et 390 px.

**Files:** Create: `docs/e2e/2026-12-23-roles-administration.md` (+ captures `docs/e2e/img/ra-*.png`)

- [ ] **Step 1:** Composer « Client demandeur », inviter un compte avec ce rôle, accepter, vérifier ce qu'il voit et ce qui lui est refusé ou masqué.
- [ ] **Step 2:** Modifier ce rôle, puis le supprimer avec remplacement. Renommer, transférer et supprimer un espace de test.
- [ ] **Step 3:** Console : désactiver un compte connecté dans un autre navigateur, tenter une connexion, réactiver ; nommer et retirer un super-admin.
- [ ] **Step 4:** Mot de passe oublié jusqu'à la reconnexion, en français puis en anglais.
- [ ] **Step 5:** Tout écart → test qui échoue, correction, scénario rejoué. **Commit** — `docs: visual check of roles and administration`

---

### Task 9: Tests de mutation

Même méthode que les plans précédents (`docs/tests-mutation/README.md`), limitée aux fichiers nouveaux et aux lignes modifiées.

- [ ] **Step 1:** Lots `permissions-p5` (`covers.ts`), `api-roles` (`src/roles/`, `src/workspaces/{lock,service}.ts`, `src/invitations/service.ts`), `api-admin` (`src/admin/`, `src/auth/`, `src/mails.ts`), `web-p5` (logique hors composants).
- [ ] **Step 2:** Mesurer, trier les survivants, re-mesurer jusqu'aux cibles (90 % API et permissions, 80 % web).
- [ ] **Step 3: Commit** — `test: harden role and administration suites with mutation testing`
