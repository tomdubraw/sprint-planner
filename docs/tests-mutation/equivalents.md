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
