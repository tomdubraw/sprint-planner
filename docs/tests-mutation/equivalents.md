# Mutants équivalents

Le code muté se comporte exactement comme l'original : aucun test ne peut les tuer. Regroupés par famille ; chacun vérifié individuellement (rejoué à la main quand c'est indiqué).

## Drizzle : valeurs `undefined` et listes vides

| Fichier:ligne | Mutateur | Raison |
|---|---|---|
| `apps/api/src/invitations/service.ts:41`, `:222`, `:260` | ObjectLiteral `select({})` | Drizzle sélectionne alors toutes les colonnes ; le résultat ne sert qu'à tester l'existence ou la longueur |
| `apps/api/src/projects/columns-service.ts:20`, `:111` | ObjectLiteral `select({})` | Idem |
| `apps/api/src/http/access.ts:73` | ObjectLiteral `select({})` | Idem |
| `apps/api/src/invitations/service.ts:80`, `apps/api/src/workspaces/service.ts:234` | ObjectLiteral `select({})` | Idem |
| `apps/api/src/tasks/service.ts:40` | ObjectLiteral `select({})` | `SELECT … FOR UPDATE` sans colonne verrouille la ligne de la même façon |
| `apps/api/src/invitations/service.ts:39` | ConditionalExpression `unique.length === 0` → `false` | Un `inArray` vide est rendu `false` par Drizzle : même résultat |
| `apps/api/src/projects/service.ts:77` | ConditionalExpression `length === 0` → `false` | Idem |
| `apps/api/src/workspaces/service.ts:232` | ConditionalExpression `projectIds.length > 0` → `true` | Idem (rejoué : survit) |
| `apps/api/src/tasks/service.ts:219`, `:220` | ConditionalExpression → `true` | Les valeurs `undefined` sont ignorées par `.set()` |
| `apps/api/src/sprints/service.ts:229`, `:230` | ConditionalExpression → `true` | `{ name: undefined }` est ignoré par `.set()` |
| `apps/api/src/projects/columns-service.ts:38` | ConditionalExpression `c.position !== position` → `true` | Réécrit la même position, aucun effet visible |

## Lignes toujours présentes (contrainte de clé étrangère ou création dans la même transaction)

| Fichier:ligne | Mutateur | Raison |
|---|---|---|
| `apps/api/src/invitations/service.ts:92` | ConditionalExpression / StringLiteral sur `!ws` | Le rôle a une clé étrangère vers l'espace : l'espace existe toujours une fois le rôle trouvé |
| `apps/api/src/invitations/service.ts:160` | OptionalChaining `ws?.name` | Même raison |
| `apps/api/src/workspaces/service.ts:35` | ConditionalExpression (recherche du rôle owner) | Les rôles intégrés sont créés dans la même transaction que l'espace |
| `apps/api/src/workspaces/service.ts:193` | ConditionalExpression / StringLiteral / LogicalOperator | Même raison ; le message n'atteint jamais le client (500 générique) |
| `apps/api/src/sprints/service.ts:100` | OptionalChaining `max.max` | Une requête d'agrégat renvoie toujours une ligne |
| `apps/api/src/sprints/service.ts:290` | StringLiteral / OptionalChaining sur `columnsById.get(...)?.name ?? ""` | La clé étrangère garantit que la colonne existe dans le projet |
| `apps/api/src/views/service.ts:72` | OptionalChaining `closedAt?.` | Un sprint clôturé a toujours `closedAt` |

## Conditions déjà couvertes par une autre vérification

| Fichier:ligne | Mutateur | Raison |
|---|---|---|
| `apps/api/src/tasks/service.ts:98` | ConditionalExpression | `{ actorId, authorId: undefined }` ou `undefined` : `can()` refuse « own » dans les deux cas |
| `apps/api/src/tasks/service.ts:198` | ConditionalExpression `v !== undefined` → `true` | Zod n'émet jamais de clé à `undefined` : `fields` est vide ou ne contient que des valeurs définies, `some` donne le même résultat |
| `apps/api/src/projects/service.ts:36` | OptionalChaining (×2) | Sans `cause`, la version mutée lève une `TypeError` au lieu de renvoyer `false` : l'erreur remonte dans les deux cas (500) |
| `apps/api/src/tasks/service.ts:255` | ConditionalExpression → `true` | `hasProjectAccess(db, null, …)` renvoie `false` pour une tâche non assignée, comme la branche d'origine |
| `apps/api/src/tasks/service.ts:339` | OptionalChaining (×2) | La branche ne s'exécute que si les deux voisins existent |
| `apps/api/src/sprints/service.ts:62` | LogicalOperator `startDate \|\| endDate` | Une borne nulle donne `false` avec `<` de toute façon ; l'API n'accepte pas de date nulle |
| `apps/api/src/sprints/service.ts:185` | ArrowFunction `() => undefined` | `if (!current) return` traite `undefined` et `null` pareil |
| `apps/api/src/sprints/service.ts:209` | LogicalOperator `\|\|` | Il faudrait une erreur 23505 sur une autre contrainte, ou ce nom de contrainte avec un autre code : impossible depuis cet `UPDATE` |
| `apps/api/src/sprints/service.ts:263` | ConditionalExpression `dest.id === sprintId` | Le sprint clôturé est actif, donc `dest.status !== "planned"` le rejette déjà |
| `apps/web/src/dnd/list-drop.ts:34` | EqualityOperator `>` → `>=` | `activeIndex === overIndex` seulement si `overId === activeTaskId`, cas déjà renvoyé plus haut |
| `apps/web/src/features/board/board-drop.ts:20` | ConditionalExpression `drop.listId === null` → `false` | Les identifiants de colonne sont toujours des chaînes : `listId` n'est jamais `null` sur le board |
| `apps/web/src/features/permissions/use-can.ts:9` | ConditionalExpression / StringLiteral sur `workspaceId !== ""` | Sans espace, la requête est désactivée et reste `isPending` : le résultat est `false` dans les deux cas |
| `packages/permissions/src/roles.ts:22` | ArrayDeclaration `allExcept([])` → `["Stryker was here"]` | Exclure une chaîne qui n'est pas une permission ne retire rien |

## Concurrence non testable de façon déterministe

| Fichier:ligne | Mutateur | Raison |
|---|---|---|
| `apps/api/src/tasks/service.ts:151` | ArrayDeclaration `lockProjects(tx, [projectId])` → `[]` | Le numéro de tâche reste sérialisé (l'`UPDATE` de `nextNumber` prend le même verrou juste après). Seule la lecture du statut du sprint précède ce verrou : la course avec une clôture simultanée n'est pas reproductible de façon déterministe. Équivalent sous l'environnement de test, pas en théorie |

## Plan 3 (contenu des tâches), 2026-12-18

Mesure `p3-after` : survivants restants après les tests ajoutés. Rejoués à la main quand c'est indiqué.

| Fichier:ligne | Mutateur | Raison |
|---|---|---|
| `apps/api/src/comments/service.ts:54`, `labels/service.ts:155`, `relations/service.ts:202`, `fields/service.ts:98` | ObjectLiteral `select({})` | Le résultat ne sert qu'à tester l'existence ou à verrouiller |
| `apps/api/src/labels/service.ts:111`, `:162`, `relations/service.ts:60`, `fields/service.ts:330` | ConditionalExpression `length === 0` → `false` | `inArray` vide rendu `false` par Drizzle : même résultat |
| `apps/api/src/labels/service.ts:184` | ConditionalExpression / EqualityOperator `removed.length > 0` | Une liste vide n'écrit aucune entrée d'historique |
| `apps/api/src/comments/service.ts:63`, `:103` | ConditionalExpression / StringLiteral sur `if (!row)` / `if (!updated)` | Inaccessible : l'insertion renvoie toujours sa ligne ; la mise à jour suit un `for update` sur la même ligne |
| `apps/api/src/relations/service.ts:226` | ConditionalExpression → `false` | Revérifié sous verrou ligne 238, même 404 ; `assertCan` passe avant, donc pas de 403 à la place |
| `apps/api/src/relations/service.ts:230` | BlockStatement `{}` | Une tâche supprimée donne ensuite `inScope(undefined)` faux : même 404 |
| `apps/api/src/fields/service.ts:92` | ArrayDeclaration `[]` → `["Stryker was here"]` | Options existantes ignorées à la création (rejoué : survit) |
| `apps/api/src/fields/service.ts:198`, `:200` | ArrayDeclaration / ConditionalExpression | Réécrit des positions identiques : aucun effet visible (rejoué : survit) |
| `apps/api/src/fields/values.ts:11` | Regex sans `^` ou sans `$` | La date reconstruite doit égaler la chaîne entière : un préfixe ou un suffixe échoue quand même |
| `apps/api/src/fields/values.ts:25`, `:28`, `:31`, `:36` | ConditionalExpression `typeof … === …` → `true` | Le second test le couvre : `Number.isFinite` ne convertit pas, `isIsoDate` exige l'égalité stricte, les options ne contiennent que des chaînes |
| `apps/web/src/components/rich-text/markdown.ts:14` | Regex `/^[a-z]+:/i` → `/[a-z]+:/i` | `new URL()` sans base rejette déjà tout href sans schéma (rejoué : survit) |
| `apps/web/src/components/rich-text/markdown.ts:67` | StringLiteral nom d'extension | Aucun effet observable (rejoué : survit) |
| `apps/web/src/components/rich-text/markdown.ts:70` | ObjectLiteral / StringLiteral (×4) du document vide | TipTap traite `{}`, `[]` et `""` comme un document vide ; le garde lui-même est tué |
| `apps/web/src/components/rich-text/markdown.ts:78` | ObjectLiteral `{ default: null }` → `{}` (×2) | Attribut absent : `undefined` au lieu de `null`, même rendu et même Markdown (rejoué : survit) |
| `apps/web/src/components/rich-text/markdown.ts:82` | ConditionalExpression → `true` | `safeHref(null)` renvoie `null` comme la branche d'origine (rejoué : survit) |
| `apps/web/src/components/rich-text/markdown.ts:114` | ArrayDeclaration `[]` → `["Stryker was here"]` | Sans placeholder, une chaîne dans `extensions` est ignorée par TipTap (rejoué : survit) |
| `apps/web/src/lib/relative-time.ts:15`, `:17`, `:42`, `:44` | ConditionalExpression / CallExpression du cache | Le cache n'est qu'une optimisation : le format recréé est identique |
| `apps/web/src/lib/relative-time.ts:31`, `:32`, `:34`, `:36` | OptionalChaining / StringLiteral `?? "year"` | Index toujours valide : le dernier seuil est infini |
| `apps/api/src/tasks/service.ts:123` | ConditionalExpression `id === null` → `false` | La requête sur `id = null` ne trouve aucune ligne : même `null` |
| `apps/api/src/tasks/service.ts:250`, `:588` | ConditionalExpression / EqualityOperator sur `length` | `inArray` vide rendu `false` par Drizzle ; la mise à jour d'une liste vide ne touche rien |
| `apps/api/src/tasks/service.ts:732` | ConditionalExpression `!fromRefs.has(from)` → `true` | Cache : la référence relue est identique |
| `apps/api/src/sprints/service.ts:336` | ConditionalExpression → `true` | `destRow` n'est renseigné que pour une destination « sprint » : `null` sinon dans les deux cas |
| `apps/api/src/views/service.ts:49` | ConditionalExpression → `false` | `byId.get(null)` vaut `undefined` comme la branche d'origine |
| `apps/api/src/projects/columns-service.ts:99` | StringLiteral `"closedSprints"` → `""` | `appendTasks` ne compare le périmètre qu'à `"all"` : `""` prend la même branche |

## Plan 4 (pièces jointes), 2026-12-21

Survivants des mesures `p4-after` (API) et `p4-after2` (web). « Rejoué » : mutation appliquée à la main, tests du domaine relancés, source restauré et vérifié par `cmp`.

| Mutant | Mutation | Pourquoi il est équivalent |
|---|---|---|
| `apps/api/src/attachments/file-type.ts:5`–`:18` (×14) | BooleanLiteral `true` → `false` des extensions refusées | `Object.hasOwn` ne teste que la présence de la clé : la valeur n'est jamais lue |
| `apps/api/src/attachments/file-type.ts:44` | StringLiteral `""` → `"Stryker was here!"` | Les deux chaînes sont des extensions acceptées |
| `apps/api/src/attachments/file-type.ts:74` (×4) | Conditions `"."` / `".."` | Les points finals sont déjà retirés : `.` et `..` ne peuvent pas arriver. Code retiré avec la correction de D1 ([to-decide.md](to-decide.md)) |
| `apps/api/src/attachments/routes.ts:80` (×2) | `consumes` | Absent du document OpenAPI rendu, sans effet à l'exécution |
| `apps/api/src/attachments/routes.ts:89` | `!Array.isArray(field)`, `field.type === "field"` → `true` | Toutes les branches finissent sur le même 400 |
| `apps/api/src/attachments/routes.ts:113` | `stream.destroy()` supprimé | Le flux détaché par `unpipe` n'est plus jamais lu |
| `apps/api/src/attachments/routes.ts:124`, `:147` | `schema: {}` | Les paramètres de chemin `z.string()` passent toujours ; swagger les déduit de l'URL |
| `apps/api/src/attachments/disk-storage.ts:41` (×2) | `"EISDIR"` | `open()` sur un dossier réussit sous macOS et Linux ; le contrôle `isFile()` qui suit couvre le cas |
| `apps/api/src/attachments/service.ts:188` (×2) | `if (!row)` après `insert … returning()` | Un insert d'une ligne la renvoie toujours |
| `apps/web/src/api/queries/attachments.ts:103`, `:105` | Dépendances `[uploadAsync]`, `[removeAsync]` → `[]` | `mutateAsync` a une référence stable (rejoué : survit) |
| `apps/web/src/components/rich-text/attachment-upload.ts:48`, `:51`, `:52`, `:59`, `:60`, `:78`, `:80`, `:201` | `?.`, `if (false)` sur des valeurs toujours présentes | Le schéma a toujours `paragraph`, `attachmentImage` et le lien ; l'état du plugin existe toujours ; un `TypeError` est capté par le `catch` voisin avec le même résultat |
| `apps/web/src/components/rich-text/attachment-upload.ts:64` | `if (view.isDestroyed)` → `if (false)` | Rejoué : survit. Cause probable, non démontrée : un éditeur détruit n'a plus de texte provisoire, donc rien n'est inséré |
| `apps/web/src/components/rich-text/attachment-upload.ts:92` | `if (node)` → `true` | `tr.insert(at, null)` ne fait rien |
| `apps/web/src/components/rich-text/attachment-upload.ts:109` | `nextId++` → `nextId--` | Les identifiants restent uniques |
| `apps/web/src/components/rich-text/attachment-upload.ts:140` (×2) | `!data &&`, `|| false` | Un presse-papiers absent donne une liste de fichiers vide, qui rend `[]` dans toutes les branches |
| `apps/web/src/components/rich-text/attachment-upload.ts:156` | Nom d'extension `""` | Aucun effet observable |
| `apps/web/src/components/rich-text/attachment-upload.ts:192`, `:206` | `return true` → `return false` | `preventDefault` déjà appelé : ProseMirror ignore un évènement déjà traité |
| `apps/web/src/components/rich-text/attachment-upload.ts:36`, `:37` | Attributs du texte provisoire | `:36` est tué au rejeu (le test vérifie `contentEditable`) : attribution de couverture par test de Stryker, comme `markdown.ts:103` au plan 3. `:37` : classe de style |
| `apps/web/src/components/rich-text/markdown.ts:114`, `:115`, `:117`, `:135`, `:155`, `:157`, `:160`, `:163`, `:176`, `:207`, `:210` | `?? []`, `?? ""`, `?.`, `tokens.length === 1` → `true` | Valeurs jamais nulles : `this.parent`, `token.tokens`, `node.attrs`, `src`, `href` existent toujours ; marked n'émet pas de paragraphe sans jeton |
| `apps/web/src/components/rich-text/markdown.ts:126` | `atom: false` | Un nœud sans contenu est une feuille, donc un atome dans tous les cas |
| `apps/web/src/components/rich-text/markdown.ts:136` | Attribut `alt` | TipTap lit déjà `alt` sur l'élément par défaut |
| `apps/web/src/components/rich-text/markdown.ts:151`, `:173` | `{ as: "span" }` supprimé | Les vues de nœud en ligne et de marque sont des `span` par défaut |
| `apps/web/src/components/rich-text/markdown.ts:156` | `id === null` → `false` | Le tokenizer n'émet un jeton image que pour un chemin de pièce jointe : l'id n'est jamais nul |
| `apps/web/src/components/rich-text/markdown.ts:223` | `trailingNode: false` → `true` | Même cas que `markdown.ts:103` au plan 3 : tué au rejeu dans le plan 3, attribution de couverture de Stryker |
| `apps/web/src/components/rich-text/markdown.ts:236` | `[]` → `["Stryker was here"]` | Sans placeholder, TipTap ignore la chaîne |

`attachment-upload.ts:132` (regex `SINGLE_IMAGE`, `\s*` → `\S*` après `<meta>`) survivait à `p4-after2` : tué ensuite par un cas ajouté (blanc entre `<meta>` et `<img>`), rejoué à la main.

## Plan 5 (rôles et administration), 2026-12-24

Survivants des mesures `after`.

| Mutant | Mutation | Pourquoi il est équivalent |
|---|---|---|
| `apps/api/src/invitations/service.ts:126`, `:332`, `apps/api/src/workspaces/lock.ts:15`, `apps/api/src/workspaces/service.ts:344` | `select({})` | Drizzle sélectionne toutes les colonnes ; seule l'existence ou l'`id` est lu |
| `apps/api/src/invitations/service.ts:53`, `:141` (×2), `:258` (×2) | `inviter?.`, `!ws`, `ws?.name ?? ""` | Lignes garanties par clé étrangère |
| `apps/api/src/invitations/service.ts:316` | Corps du `if` → `{}` | Le verrou est quand même demandé ; l'invitation, supprimée avec l'espace, est relue juste après et donne le même 410 |
| `apps/api/src/invitations/service.ts:437` | `input.body?.` → `input.body.` | `newAccountInput` lève déjà l'erreur si le corps est absent |
| `apps/api/src/invitations/service.ts:455` | `createdUserId` → `true` | Une suppression sur un identifiant nul ne touche rien |
| `apps/api/src/workspaces/lock.ts:19` (×2) | `rows.length > 0` toujours vrai | La lecture suivante (adhésion ou invitation) ne trouve rien et donne la même erreur |
| `apps/api/src/workspaces/service.ts:224` (×2), `:354` (×2) | Raccourci pour un acteur `"all"` | `assertTargetWithinActorScope` et `canSeeProject` acceptent déjà un acteur non limité |
| `apps/api/src/workspaces/service.ts:260`, `:268`, `:271` (×3), `:299` (×2) | `?.`, gardes « rôle ou membre absent » | Compte, rôles intégrés et membre relus sous le verrou : toujours présents |
| `apps/api/src/workspaces/service.ts:342` (×2) | `projectIds.length > 0` → `true` | `inArray` vide rendu `false` par Drizzle |
| `apps/api/src/roles/service.ts:33` | `"owner"` → `""` | `indexOf` rend -1 : le propriétaire reste premier |
| `apps/api/src/roles/service.ts:85` (×2), `:135`, `apps/api/src/tasks/service.ts:121`, `apps/api/src/auth/auth.ts:17` | `?.` → `.` | Agrégat ou compte toujours présent |
| `apps/api/src/roles/service.ts:177` (×2), `:219` (×2), `:266` (×2), `apps/api/src/admin/service.ts:185` (×2) | Gardes après `returning()` ou relecture | La ligne est toujours rendue sous le verrou ; aucun chemin ne supprime un compte |
| `apps/api/src/roles/service.ts:216` | `name !== undefined` → `true` | `.set()` ignore les valeurs `undefined` |
| `apps/api/src/roles/routes.ts:31` (×2), `:40`, `:64`, `:81`, `apps/api/src/admin/routes.ts:36` (×2), `:42` (×2), `:50`, `:69` | Schémas de réponse ou de paramètres → `{}` | Les services rendent exactement les champs du DTO ; seul le document OpenAPI change |
| `apps/api/src/admin/service.ts:112` | `userId === undefined` → `true` | Lit toutes les adhésions, n'utilise que celles du compte demandé : performance seulement |
| `apps/api/src/auth/password-reset.ts:33` | Message de l'erreur → `""` | Seul `err.name` est journalisé |
| `apps/api/src/auth/auth.ts:47` (×3), `:48` (×2) | `type`, `required`, `defaultValue` | Ces réglages ne servent qu'aux entrées du client, bloquées par `input: false` (muté : trois tests échouent) ; `createCredentialUser` fixe toujours `isSuperAdmin` |
| `apps/web/src/api/queries/admin.ts:10`, `:19`, `apps/web/src/api/queries/roles.ts:16` | Dernier segment d'une clé de requête → `""` | La clé reste distincte et sous le même préfixe |
| `apps/web/src/features/auth/auth-client.ts:14` | `typeof body.code === "string"` → `true` | Le code n'est comparé qu'à des chaînes avec `===` |
| `apps/web/src/features/auth/use-profile-language.ts:21` | `[me]` → `[]` | Le routeur charge `me` avant de monter l'écran (rejoué : survit) |
| `apps/web/src/features/auth/use-profile-language.ts:32`, `:38` | `++` → `--`, message de l'erreur | Le compteur reste unique ; l'erreur est captée sans lire son texte |
| `apps/web/src/features/settings/use-settings-access.ts:15` (×2) | `workspaceId !== ""` | Sans espace, la requête est désactivée et reste `isPending` |

## Plan 6 (temps réel), 2026-12-24

Survivants des mesures `after` ; numéros de ligne après suppression de la branche morte.

| Mutant | Mutation | Pourquoi il est équivalent |
|---|---|---|
| `apps/api/src/live/hooks.ts:19`, `:33` | Nom décoré `"live"`, `?? ""` | `undefined` et `null` se comportent pareil ; l'URL de la route est toujours définie |
| `apps/api/src/live/hooks.ts:37` | `method === "PATCH"` → `true` | La route n'a pas d'autre écriture |
| `apps/api/src/live/hooks.ts:45` (×2), `apps/api/src/attachments/routes.ts:160` | `projects.size > 0`, `request.live` → `true` | `requireProject` note toujours le projet d'une écriture |
| `apps/api/src/live/hooks.ts:48`, `apps/api/src/live/hub.ts:145` | Revérifie plus de connexions | Travail en plus ; seules celles déjà sans accès sont coupées |
| `apps/api/src/http/access.ts:255`, `:256` (×2), `:257`, `apps/api/src/live/tracking.ts:49` | Cherche les projets reliés sans besoin | Une lecture n'émet rien et le signal `task` ne lit pas les liens : performance seulement |
| `apps/api/src/live/tracking.ts:45` | `withLinks = true` → `false` | Seul le déplacement de tâche utilise ce défaut : il ne retire aucun lien à la destination, relue après l'écriture |
| `apps/api/src/live/tracking.ts:57` | `linked.delete(id)` retiré | La connexion est déjà servie par `direct`, une seule fois |
| `apps/api/src/live/hub.ts:47`, `:226` | `unref`, `clearInterval` | Arrêt du processus seulement |
| `apps/api/src/live/hub.ts:75`, `:76` | Corps de `settled` → `{}`, boucle → `false` | `settled` ne sert qu'aux tests |
| `apps/api/src/live/hub.ts:112` | `select({})` | Seule l'existence est lue |
| `apps/api/src/live/hub.ts:123` | `connections.delete` retiré | L'événement `close` le fait aussi, et `#send` vérifie que la connexion est ouverte |
| `apps/api/src/live/hub.ts:165` | Comparaison d'espace → `true` | Une relation reste dans un espace (`relations/service.ts:122`, `:220`) |
| `apps/web/src/features/live/live-connection.ts:10` | `typeof data !== "string"` → `false` | Une trame binaire ne donne jamais un JSON valide |
| `apps/web/src/features/live/live-connection.ts:14` | Corps du `catch` → `{}` | Le message reste `undefined`, ce qui donne aussi `null` |
| `apps/web/src/features/live/live-connection.ts:55` | `lost = false` → `true` | Pas de seconde ouverture sans nouvelle connexion, donc sans nouvelle coupure |
| `apps/web/src/features/live/live-connection.ts:64`, `:66`, `:79`, `:81` | `stopped`, `!socket` | Les gestionnaires sont retirés à l'arrêt, un socket ne se ferme qu'une fois et existe toujours |
| `apps/web/src/features/live/use-live-project.ts:54`, `:56` (×2), `:137` | Défaut `enabled`, `warn: false`, `stop?.` | L'appelant passe toujours `enabled` ; simple avertissement en console ; `stop` est toujours défini |
| `apps/web/src/features/tasks/use-description-draft.ts:36` | `saving === null` → `false` | Sans enregistrement en cours, le second membre est toujours vrai |
| `apps/web/src/features/tasks/use-description-draft.ts:68`, `:89` | Comparaisons de version | Une lecture plus ancienne avec le même texte n'arrive pas ; à version égale, les deux textes sont les mêmes |
| `apps/web/src/features/tasks/use-description-draft.ts:72`, `:176`, `:188` | `key + 1` → `key - 1` | La clé doit seulement changer |
| `apps/web/src/features/tasks/use-description-draft.ts:77`, `:80`, `:111` | Valeurs initiales des refs, `[taskId]` | Réécrites aussitôt ; le panneau est monté par tâche |
| `apps/web/src/features/tasks/use-description-draft.ts:106`, `:155`, `:162`, `:201` | Comparaison au texte connu, `draft !== null` | Un brouillon égal au texte connu est effacé pendant le rendu |
| `apps/web/src/features/tasks/use-description-draft.ts:154` | `draft.text !== saving` → `true` | La reprise ne trouve plus de brouillon à enregistrer |
| `apps/web/src/features/tasks/use-description-draft.ts:183` (×5) | Gardes de `keepMine` | Le bouton est désactivé dans ces états |
| `apps/web/src/features/tasks/use-description-draft.ts:211` | `onChange(md)` retiré | L'éditeur a déjà transmis le même texte |

## Plan 7, lot A (recherche, Mes tâches, filtres), 2026-12-27

Survivants des mesures `after`.

| Mutant | Mutation | Pourquoi il est équivalent |
|---|---|---|
| `apps/api/src/filters/routes.ts:52` (×2), `:64`, `:72`, `apps/api/src/search/routes.ts:37`, `:56` | Schémas de réponse ou de paramètres → `{}` | Les services rendent exactement les champs du DTO ; seul le document OpenAPI change |
| `apps/api/src/search/routes.ts:55` | `default("false")` → `""` | Seul `"true"` est comparé |
| `apps/api/src/filters/service.ts:37`, `:44`, `apps/api/src/tasks/locks.ts:36`, `apps/api/src/tasks/service.ts:107` | `select({})` | Seuls le verrou et l'existence de la ligne servent |
| `apps/api/src/filters/service.ts:58`, `apps/api/src/search/service.ts:81` | `?.` → `.` | Un agrégat ou un `select` sans table rend toujours une ligne |
| `apps/api/src/search/service.ts:37`, `:122` | `[]` → `["Stryker was here"]` | Le premier élément est ignoré ; un ordre constant ne trie rien |
| `apps/api/src/search/service.ts:81`, `:130` | `/\s+/` → `/\s/`, `filter(Boolean)` retiré | Les morceaux vides sont écartés, ou contenus dans tout texte |
| `apps/api/src/search/service.ts:112` (×3), `:117` (×2), `:118` (×2), `:152` (×2) | Mots courts et longs cherchés par les deux chemins, listes vides comprises | Même condition posée deux fois : performance seulement |
| `apps/api/src/search/service.ts:128` | `>= 4` → `> 4` | À 4 lettres, un mot du lexique n'atteint 0,5 qu'en contenant déjà le mot cherché |
| `apps/api/src/search/service.ts:131` | `parts.filter(isLong)` → `parts` | Les autres mots restent exigés tels quels par `others` |
| `apps/api/src/search/service.ts:132` (×4) | Sortie anticipée retirée | La seconde recherche a une limite nulle, ou ne trouve que des tâches déjà exclues |
| `apps/api/src/tasks/service.ts:326` | `assigneeId` → `true` | Prend le verrou d'espace sans besoin et relit les mêmes droits |
| `apps/web/src/features/filters/match.ts:88` (×4) | `from`, `to` définis → `true` | Une comparaison avec `undefined` est fausse |
| `apps/web/src/features/filters/match.ts:120` (×2) | `text !== ""` | Tout texte contient la chaîne vide |
| `apps/web/src/features/filters/use-condition-field.ts:56` | `[]` → `["Stryker was here"]` | Cet élément n'a pas d'identifiant et ne peut pas correspondre |
| `apps/web/src/features/filters/use-condition-field.ts:134` | `?.` → `.` | L'API n'accepte que des dates valides |

## Plan 8 (notifications), 2026-12-29

Survivants des mesures `p8`, après les tests ajoutés.

| Mutant | Mutation | Pourquoi il est équivalent |
|---|---|---|
| `apps/api/src/notifications/routes.ts:51`, `:53`, `:65` (×2), `:91` (×2), `:105`, `apps/api/src/comments/routes.ts:34`, `:36` | Schémas de réponse → `{}` | Les services rendent exactement les champs du DTO ; seul le document OpenAPI change |
| `apps/api/src/comments/service.ts:86`, `:87`, `apps/api/src/tasks/service.ts:811` (×2) | `filter((id) => id !== null)` retiré | `null` dans une liste `in (…)` ne désigne personne |
| `apps/api/src/tasks/service.ts:813` | `[]` → `["Stryker was here"]` | Les destinataires ne servent que si le statut change |
| `apps/api/src/notifications/service.ts:119`, `:142`, `digest.ts:169` | `?.` → `.` | Une page pleine a un dernier élément ; un agrégat et le verrou rendent toujours une ligne |
| `apps/api/src/notifications/service.ts:125` | `select({})` | Seul le nombre de lignes est lu |
| `apps/api/src/notifications/service.ts:168` | Sortie anticipée retirée | Une mise à jour sur une liste vide n'écrit rien |
| `apps/api/src/notifications/settings.ts:49` | Texte de l'erreur → `""` | Texte technique, l'interface lit le code |
| `apps/api/src/sprints/service.ts:248`, `:249` | `!== undefined` → `true` | Drizzle ignore les champs `undefined` |
| `apps/api/src/notifications/digest.ts:59` | Relecture d'une personne → de toutes | Le contenu est relu pour la personne visée ; sans rien pour elle, rien ne part |
| `apps/api/src/notifications/digest.ts:139` | `code === "EENVELOPE"` → `true` | Un refus à `RCPT TO` porte toujours ce code |
| `apps/api/src/mails.ts:76`, `:91` | `?.` → `.` | Un événement sans tâche a toujours un sprint |
| `apps/web/src/api/queries/notifications.ts:33` (×2), `:71` (×2) | Erreur non levée | Une lecture qui rend `undefined` est déjà une erreur pour React Query |
| `apps/web/src/api/queries/notifications.ts:29`, `:40`, `:68` (×3) | Clés de requête | Elles restent distinctes et sous le même préfixe |
| `apps/web/src/api/refresh-queries.ts:12` (×2), `:18` | `fetchStatus === "idle"`, `?.` | La relecture en trop est partagée avec celle en cours ; une requête en lecture a toujours une promesse |
| `apps/web/src/features/notifications/use-read-task-notifications.ts:27` | `[]` → `["Stryker was here"]` | Cet élément n'est pas non lu |

Correctifs de relecture (lots `*-fixes`, numéros de ligne après ces correctifs) :

| Mutant | Mutation | Pourquoi il est équivalent |
|---|---|---|
| `apps/api/src/notifications/digest.ts:96` | `select({})` | Drizzle sélectionne toutes les colonnes |
| `apps/api/src/notifications/digest.ts:117` (×2) | `?.` → `.`, `??` → `&&` | La ligne vient d'être créée ; l'ancienne date, déjà hors délai, ne retient rien |
| `apps/api/src/notifications/digest.ts:137` | Code par défaut `""` → autre texte | Aucun des deux n'est dans la liste |
| `apps/api/src/notifications/digest.ts:167` | `code === "EENVELOPE"` → `true` | Un refus à `RCPT TO` porte toujours ce code |
| `apps/api/src/workspaces/service.ts:216` | `[]` → `["Stryker was here"]` | Verrouiller un projet inexistant ne verrouille rien |
| `apps/web/src/router.tsx:266` | `type !== "error"` → `false` | Les autres actions n'ont pas d'erreur `ApiError` |
| `apps/web/src/router.tsx:271` (×2) | `resetQueries` élargi | Le garde efface toutes les données juste après |
| `apps/web/src/features/backlog/backlog-page.tsx:107` | `?.` → `.` | La ligne est montée quand l'effet s'exécute |

Pas équivalents, laissés sans test : `digest.ts:109` et `:158` (déjà connus, ci-dessous) ; `router.tsx:270` (×3), une session relue pour rien depuis une page publique ; `backlog-page.tsx:109`, `:110`, `:112` (×2), la perte d'un autre paramètre d'adresse à l'ouverture d'un récapitulatif.

Pas équivalents, laissés sans test :

| Mutant | Mutation | Conséquence |
|---|---|---|
| `apps/api/src/notifications/digest.ts:120` | Garde retirée | Un e-mail vide si l'accès est retiré entre deux lectures qui se suivent |
| `apps/api/src/notifications/digest.ts:133`, `:175` (×2) | Contenu du journal | Diagnostic moins précis |
| `apps/web/src/features/notifications/use-read-task-notifications.ts:12` (×2) | Écouteur non retiré | Aucun effet visible après la fermeture du panneau |

## Plan 9 (API et MCP)

| Mutant | Mutation | Pourquoi il est équivalent |
|---|---|---|
| `apps/api/src/api-keys/service.ts:45`, `:51` | `select({})` | Drizzle sélectionne toutes les colonnes |
| `apps/api/src/api-keys/service.ts:49` | Compte non vérifié → `false` | Une désactivation supprime aussi les sessions : la vérification suivante refuse |
| `apps/api/src/auth/auth.ts:30`, `:83` (×2), `:84` (×3) | `?.` → `.`, conditions → `true` | Une session naît toujours d'une connexion par mot de passe, avec son contexte et un compte |
| `apps/api/src/auth/auth.ts:39` | `provider: "pg"` → `""` | Ligne non modifiée par ce plan |
| `apps/api/src/http/auth-hooks.ts:53` (×2), `:54` | `$` retiré, valeurs par défaut | Un en-tête tient sur une ligne ; un texte quelconque est refusé comme un texte vide |
| `apps/api/src/http/auth-hooks.ts:146` (×3) | `err.status === 401` → `true` | Seul un 401 est levé là, hors panne |
| `apps/api/src/openapi.ts:21` (×3) | Route sans schéma | Chaque route en a un |
| `apps/api/src/mcp/routes.ts:8`, `:11` (×2) | Adresse de la requête, `?.`, `??` | Le SDK ne lit pas le chemin ; la clé est exigée avant |
| `apps/api/src/mcp/tools.ts:50` | `destructiveHint: true` → `{}` | Valeur par défaut du protocole |
| `apps/api/src/mcp/tools.ts:151` | Vue par défaut `"backlog"` → `""` | Tout ce qui n'est pas `board` est le backlog |
| `apps/web/src/api/queries/api-keys.ts:12` (×2), `:15` (×2) | Clé de requête, erreur non levée | La clé reste distincte ; une lecture qui rend `undefined` est déjà une erreur pour React Query |

Pas équivalents, laissés sans test :

| Mutant | Mutation | Conséquence |
|---|---|---|
| `apps/api/src/mcp/routes.ts:12`, `:13`, `:16` | Options du SDK, `onerror` | Réponse en flux au lieu de JSON pour les clients récents, diagnostics sur la console |
| `apps/api/src/mcp/routes.ts:19` | `handler.close()` retiré | Aucun abonnement n'est ouvert : rien à fermer aujourd'hui |
| `apps/api/src/openapi.ts:46` (×3), `:50`, `:55` ; `mcp/tools.ts:55` (×2), `:272` | Titre, version, descriptions | Textes du document et des outils |
| `apps/api/src/api-keys/service.ts:77`, `http/auth-hooks.ts:155` | Message d'erreur | Texte seul, le code est vérifié |
