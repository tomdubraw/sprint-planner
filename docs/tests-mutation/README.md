# Tests de mutation : sprint-planner

Outil : StrykerJS 10.1.1 avec le runner Vitest, démarré le 2026-12-16 (plan 1, tâche 15). Méthode et reprise : voir plus bas.

## Cibles

| Périmètre | Cible |
|---|---|
| `packages/permissions`, `apps/api` (domaine et HTTP) | 90 % des mutants valides détectés, puis 100 % des tuables (le reste dans [equivalents.md](equivalents.md)) |
| `apps/web` (logique hors composants) | 80 %, même règle ensuite |

## Où on en est

| # | Section | Mutants | Détectés avant | Détectés après | Cible | Statut | Durée (après) |
|---|---|---|---|---|---|---|---|
| 1 | `packages/permissions` | 103 | 91 (88,3 %) | 102 (99,0 %) | 90 % | Fait | 1 min |
| 2 | `apps/api` HTTP (`http/`, `errors.ts`) | 143 | 121 (84,6 %) | 142 (99,3 %) | 90 % | Fait | 7 min |
| 3 | `apps/api` tâches | 349 | 280 (80,2 %) | 341 (97,7 %) | 90 % | Fait | 22 min |
| 4 | `apps/api` sprints et vues | 267 | 219 (82,0 %) | 254 (95,1 %) | 90 % | Fait | 14 min |
| 5 | `apps/api` espaces et invitations | 322 | 254 (78,9 %) | 305 (94,7 %) | 90 % | Fait | 15 min |
| 6 | `apps/api` projets et colonnes | 179 | 145 (81,0 %) | 173 (96,6 %) | 90 % | Fait | 9 min |
| 7 | `apps/web` logique | 154 | 136 (88,3 %) | 149 (96,8 %) | 80 % | Fait | 2 min |
| | **Total mesuré** | 1 517 | 1 246 (82,1 %) | 1 466 (96,6 %) | | | 70 min |

Scores mesurés avec les seuls tests de chaque section : borne basse. Les mutants restants sont tous listés dans [equivalents.md](equivalents.md), sauf deux tués après la dernière mesure par des tests ajoutés et rejoués à la main (`workspaces/service.ts:250`, `use-dnd-accessibility.ts:18`).

### Plan 3 (contenu des tâches)

| Lot | Périmètre | Mutants | Détectés avant | Détectés après | Cible | Durée (après) |
|---|---|---|---|---|---|---|
| `api-content-a` | activity, labels, comments (fichiers entiers) | 187 | 156 (83,4 %) | 177 (94,7 %) | 90 % | 5 min |
| `api-relations` | relations (fichier entier) | 209 | 170 (81,3 %) | 204 (97,6 %) | 90 % | 5 min |
| `api-fields` | fields, values (fichiers entiers) | 355 | 305 (85,9 %) | 344 (96,9 %) | 90 % | 7 min |
| `api-p3-reste` | lignes survivantes du plan 3 dans tasks, sprints, views, columns | 45 | — | 37 (82,2 %) | équivalents listés | 3 min |
| `web-contenu` | lignes survivantes de 4 fichiers web | 117 | — | 97 (82,9 %) | 80 % | 6 min |

- Base web avant, sur les 4 fichiers entiers et avec tous les tests web : 131/188 (69,7 %). Le lot après ne mesure que les lignes qui avaient des survivants, avec les seuls tests de ces fichiers : borne basse, pas directement comparable. Les mutants restants de ces lignes sont tous équivalents (dont `markdown.ts:103`, tué au rejeu à la main).
- `relations/service.ts:304` est tué par un test ajouté après la mesure (rejoué à la main) : 205/209.
- Survivants restants : tous dans [equivalents.md](equivalents.md), section plan 3.

### Plan 4 (pièces jointes)

| Lot | Périmètre | Mutants | Détectés avant | Détectés après | Cible | Durée (après) |
|---|---|---|---|---|---|---|
| `api-attachments` | file-type, service, garbage, disk-storage, routes (fichiers entiers) | 455 | 349 (76,7 %) | 426 (93,6 %) | 90 % | 16 min |
| `web-attachments` | requêtes et plugin d'envoi (fichiers entiers), lignes du plan 4 dans `markdown.ts`, formatage des tailles | 430 | 293 (68,0 %) | 383 (89,1 %) | 80 % | 15 min |

- Le pilote S3 (`s3-storage.ts`) est hors du lot. Il est testé contre MinIO par les tests communs aux deux pilotes (`storage.test.ts`, `describe.each`) et par `s3-storage.test.ts`, mais il n'a pas été muté.
- `attachment-upload.ts:132` est tué par un cas ajouté après la mesure (rejoué à la main) : 384/430.
- Survivants restants : tous dans [equivalents.md](equivalents.md), section plan 4.

### Plan 5 (rôles et administration)

| Lot | Périmètre | Mutants | Détectés avant | Détectés après | Cible | Durée (avant / après) |
|---|---|---|---|---|---|---|
| `permissions-p5` | `covers.ts` (fichier entier) | 26 | 26 (100,0 %) | 26 (100,0 %) | 90 % | < 1 min |
| `api-roles` | rôles et verrou d'espace (fichiers entiers), lignes modifiées des espaces, invitations, tâches, accès | 577 | 495 sur 596 (83,1 %) | 533 (92,4 %) | 90 % | 40 / 20 min |
| `api-admin` | console, réinitialisation, e-mails (fichiers entiers), lignes modifiées de l'authentification et de `app.ts` | 358 | 312 (87,2 %) | 342 (95,5 %) | 90 % | 34 / 11 min |
| `web-p5` | logique hors composants : requêtes, client d'authentification, langue du profil, accès aux réglages | 214 | 146 (68,2 %) | 205 (95,8 %) | 80 % | 26 / 13 min |

- « Après » se déduit : seules les lignes (API) ou les fichiers (web) qui avaient des survivants ont été remesurés ; le reste était déjà détecté et aucun test n'a été retiré.
- `api-roles` perd 19 mutants : la vérification préalable du nom d'un rôle a été supprimée, l'index unique donnait déjà la même réponse 409.
- Les composants React (`.tsx`) ne sont pas mutés, comme aux plans précédents.
- Survivants restants : tous dans [equivalents.md](equivalents.md), section plan 5.

### Plan 6 (temps réel)

| Lot | Périmètre | Mutants | Détectés avant | Détectés après | Cible | Durée (avant / après) |
|---|---|---|---|---|---|---|
| `api-live` | `live/` (fichiers entiers), lignes modifiées des tâches, pièces jointes, accès et sessions | 341 | 305 (89,4 %) | 317 (93,0 %) | 90 % | 43 / 15 min |
| `web-live` | connexion, rafraîchissement, brouillon de description (fichiers entiers), `use-synced-draft` | 468 | 393 sur 482 (81,5 %) | 436 (93,2 %) | 80 % | 31 / 14 min |

- « Après » se déduit : seules les lignes qui avaient des survivants ont été remesurées, mutants appariés entre les deux rapports.
- Cinq survivants sur plusieurs lignes échappent à une plage d'une ligne et restent comptés non détectés : `hub.ts:75`, `hub.ts:131`, `tasks/routes.ts:176`, `live-connection.ts:14`, `use-description-draft.ts:210` (`:212` avant la suppression). Rejoués à la main, `hub.ts:131`, `tasks/routes.ts:176` et `use-description-draft.ts:210` sont tués ; les deux autres sont équivalents.
- `web-live` perd 14 mutants : une branche jamais atteinte de `use-description-draft.ts` a été supprimée.
- `use-live-project.ts:80` et `:84` (3 mutants) survivent au lot « après », qui n'inclut pas `project-pages.test.tsx` ; ce fichier les détectait à la première mesure : comptés détectés.
- Survivants restants : tous dans [equivalents.md](equivalents.md), section plan 6.

### Plan 7, lot A (recherche, Mes tâches, filtres)

| Lot | Périmètre | Mutants | Détectés avant | Détectés après | Cible | Durée (avant / après) |
|---|---|---|---|---|---|---|
| `api-search` | `search/`, `filters/` (fichiers entiers) | 269 | 223 (82,9 %) | 237 (88,1 %) | 90 % | 19 / 13 min |
| `api-verrous` | lignes modifiées des tâches, commentaires, labels, champs, relations, pièces jointes, accès, espaces | 121 | 102 (84,3 %) | 118 (97,5 %) | 90 % | 14 / 10 min |
| | **Total API** | 390 | 325 (83,3 %) | 355 (91,0 %) | 90 % | |
| `web-filtres` | comparaison et champs des filtres, requêtes, `use-debounced` (fichiers entiers) | 434 | 358 (82,5 %) | 426 (98,2 %) | 80 % | 27 / 9 min |

- « Après » se déduit : seules les lignes qui avaient des survivants ont été remesurées, mutants appariés entre les rapports.
- `api-search` reste sous 90 % : ses 32 survivants sont équivalents, sauf l'instantané unique de `search/service.ts:216` (voir ci-dessous).
- Le lot `api-verrous` n'incluait pas les tests des pièces jointes : `attachments/service.ts:176` et `:262`, rejoués à la main, sont tués et comptés détectés.
- **Trou connu** : `search/service.ts:216` (×2), le niveau `repeatable read` de « Mes tâches ». Le tester demanderait d'arrêter la requête entre ses deux lectures.
- Autres survivants : tous dans [equivalents.md](equivalents.md), section plan 7.

### Plan 8 (notifications)

| Lot | Périmètre | Mutants | Détectés avant | Détectés après | Cible | Durée (avant / après) |
|---|---|---|---|---|---|---|
| `api-notifs` | `notifications/` hors e-mails (fichiers entiers), lignes modifiées des tâches, commentaires, sprints, invitations, accès | 279 | 254 (91,0 %) | 258 (92,5 %) | 90 % | 33 min / voir ci-dessous |
| `api-digest` | `digest.ts` (fichier entier), lignes modifiées des e-mails, de l'envoi et de la configuration | 176 | 162 (92,0 %) | 167 (94,9 %) | 90 % | 16 min / voir ci-dessous |
| | **Total API** | 455 | 416 (91,4 %) | 425 (93,4 %) | 90 % | |
| `web-notifs` | requêtes, relecture après un changement, redirection après connexion, marquage par le panneau (fichiers entiers), lignes modifiées du temps réel et des noms de membres | 170 | 141 (82,9 %) | 155 (91,2 %) | 80 % | 14 min / voir ci-dessous |
| `api-notifs-fixes` | lignes modifiées par les correctifs de relecture : e-mails, commentaires, accès d'un membre | 110 | 96 (87,3 %) | 101 (91,8 %) | 90 % | 11 min / rejeu à la main |
| `web-notifs-fixes` | idem : session expirée, récapitulatif de sprint, temps réel, cloche | 97 | 81 (83,5 %) | 86 (88,7 %) | 80 % | 7 min / rejeu à la main |

- Lots `*-fixes` : sept mutants rejoués à la main, tous détectés ; trois autres, sur les mêmes conditions (`router.tsx:268` ×2, `comments/service.ts:58`), en sont déduits. `comments/service.ts:58` était déjà couvert par les tests des notifications, absents du lot.
- « Après » se déduit : seules les lignes visées par les tests ajoutés ont été remesurées (9 min pour les trois lots). `refresh-queries.ts:12` (×3) et `:16` (×2), `mails.ts:93` et `use-read-task-notifications.ts:39`, tués par des tests ajoutés après cette remesure, ont été rejoués à la main.
- `api-notifs` n'incluait pas les tests de l'historique : `tasks/service.ts:823`, `:829` et `:833` (×2) sont tués par eux.
- `web-notifs` n'incluait pas `use-member-name.test.tsx` : `use-member-name.ts:21` (×2) et `:23` sont tués par lui (rejoués à la main).
- `redirect-target.ts:11` (origine) survit au lot « après », qui n'inclut pas toute la connexion ; la première mesure le détectait : compté détecté.
- **Trous connus**, sans test : `digest.ts:120` (accès retiré entre deux lectures qui se suivent), le contenu des lignes de journal, et le retrait d'un écouteur côté web, sans effet visible (voir [equivalents.md](equivalents.md)).
- Autres survivants : tous dans [equivalents.md](equivalents.md), section plan 8.

### Plan 9 (API et MCP)

| Lot | Périmètre | Mutants | Détectés avant | Détectés après | Cible | Durée (avant / après) |
|---|---|---|---|---|---|---|
| `api-keys` | clés et document OpenAPI (fichiers entiers), lignes modifiées de l'authentification et du temps réel | 248 | 208 (83,9 %) | 222 (89,5 %) | 90 % | 49 min / voir ci-dessous |
| `api-mcp` | `mcp/` (fichiers entiers), schémas de corps des tâches, sprints et commentaires | 337 | 320 (95,0 %) | 325 (96,4 %) | 90 % | 46 min / voir ci-dessous |
| | **Total API** | 585 | 528 (90,3 %) | 547 (93,5 %) | 90 % | |
| `web-keys` | requête des clés (fichier entier) | 11 | 7 (63,6 %) | 7 (63,6 %) | 80 % | 1 min |

- « Après » se déduit : seules les lignes visées par les tests ajoutés ont été remesurées (`api-p9-after`, 2 min).
- `web-keys` et `api-keys` restent sous la cible par leurs seuls survivants équivalents ou de texte. La page elle-même est un composant, hors du périmètre mesuré.
- `auth.ts` : la ligne `disabledPaths` n'est pas dans le lot (numéro décalé) ; son test échouait avant la correction.
- Survivants restants : tous dans [equivalents.md](equivalents.md), section plan 9.

Décisions ouvertes : [to-decide.md](to-decide.md) (0 ouverte ; D1 et D2 corrigés).

## Méthode

1. Lots par section dans `batches/<section>.batches` (`nom | fichiers à muter | tests`).
2. Une mesure à la fois, concurrence 2 : depuis le dossier du paquet, `CONCURRENCY=2 TOOL=stryker TRACKING=<ce dossier> <skill>/scripts/run-batches.sh <ce dossier>/batches/<section>.batches <tag>`.
3. Score : `python3 <skill>/scripts/score.py reports/<lot>-<tag>.json --by-file` ; survivants : `--survivors <fichier>`.
4. Survivants triés : tests pour les trous, [equivalents.md](equivalents.md), [to-decide.md](to-decide.md).
5. Re-mesure des seuls lots touchés, sans mode incrémental, avec un nouveau tag.
6. Pour une branche : ne mesurer que les lignes modifiées ou survivantes (plages Stryker `src/x.ts:12-30` dans le fichier de lots), avec les tests du domaine (y compris `src/activity/` quand la ligne écrit l'historique). Pas de remesure des fichiers entiers du plan précédent.
7. Rejouer un mutant à la main toujours avec un délai externe (`timeout`) et jamais en tuant Vitest en boucle : chaque Vitest tué laisse son conteneur Postgres de test (`docker ps --filter label=org.testcontainers=true`).

`<skill>` = le dossier des scripts de lots (`run-batches.sh`, `score.py`). Les rapports JSON (`reports/`) ne sont pas versionnés.

:::warning
Stryker mute les sources **en place** pendant une mesure. Ne jamais lancer `run-batches.sh` avec un délai qui peut le tuer, ni éditer les sources pendant qu'il tourne. Après une interruption : `git status` ; restaurer les sources instrumentées (`// @ts-nocheck` en tête) et supprimer les `stryker-setup-*.js`.
:::

## Reprise

Plans 1, 3, 4, 5, 6, 7 (lot A) et 8 terminés côté mutation. Pour une branche suivante : lots limités aux lignes modifiées (point 6 de la méthode), nouveau tag.
