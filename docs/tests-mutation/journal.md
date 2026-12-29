# Journal

## 2026-12-16

- **Mesure initiale** (`before`), concurrence 2 : 1 517 mutants, 1 246 détectés (82,1 %). Pires fichiers : `tasks/service.ts` (69), `sprints/service.ts` (45), `invitations/service.ts` (42), `workspaces/service.ts` (26).
- `packages/permissions` : tests ajoutés dans `can.test.ts`, re-mesure 102/103 (99,0 %).
- `apps/web` logique : tests resserrés dans `drop-target.test.ts` et `use-dnd-accessibility.test.tsx`, re-mesure 149/154 (96,8 %).
- `apps/api` : deux agents en parallèle, tests seulement, un mutant représentatif rejoué à la main par test (≈ 87 rejoués). Sept fichiers `*-mutation.test.ts` ajoutés.
- **10:34 → 11:44** re-mesure (`after`) : http 99,3 %, tâches 97,7 %, sprints 95,1 %, espaces 94,7 %, projets 96,6 %. Total 1 466/1 517 (96,6 %).
- Incident : la première re-mesure avait un délai d'une heure, tué pendant le lot `api-projects` ; Stryker travaillant en place, les sources d'`apps/api` sont restées instrumentées. Restaurées depuis `HEAD` (aucune modification de source non commitée), `@ts-nocheck` retiré des nouveaux tests, `stryker-setup-*.js` supprimés, lot relancé sans délai.
- Derniers survivants triés : deux tués par des tests ajoutés (rôle seul conservant les projets sélectionnés, annonce de survol pour une tâche inconnue), le reste équivalent.
- Aucun bug suspecté.

## 2026-12-17 / 2026-12-18 (plan 3, contenu des tâches)

- **Mesure `p3-before`** (2026-12-17, 15:04 → 17:11, 2 h 07) : lots content, relations, fields, plus remesure complète des lots tasks, sprints, workspaces, projects et web. Trop large : le lot web relançait toute la suite pour 57 mutants statiques (30 dans `label-colors.ts`, présentation), et les lots du plan 1 n'avaient que peu de lignes changées.
- Incident : des rejeux à la main tués par délai ont laissé 106 conteneurs Postgres de test (Testcontainers), saturant Docker (6 Go) ; tous les lancements suivants bloquaient. Conteneurs de la session supprimés. Cause côté test aussi : un test de course qui échouait avant `hold.finish()` laissait sa transaction ouverte et le pool ne se fermait plus ; `holdTx` libère désormais la transaction en fin de test (vérifié : mutant appliqué, échec en 137 ms au lieu d'un blocage).
- Veille du Mac (batterie, couvercle fermé) pendant la nuit : tests en dépassement de délai sans rapport avec le code ; rien de mesuré pendant ce temps.
- **Méthode retenue ensuite** : ne mesurer que les lignes modifiées ou survivantes (plages `fichier.ts:L-L` de Stryker), avec les tests du domaine concerné. Lot web : 40 min → 6 min ; lignes restantes des services du plan 1 : 3 min.
- **Mesure `p3-after`** (2026-12-18, 09:04 → 09:32) : content 94,7 %, relations 97,6 %, fields 96,9 %, web (lignes survivantes) 82,9 %, lignes restantes des services du plan 1 82,2 % (les 8 restants équivalents).
- Deux mutants comptés survivants par Stryker sont tués au rejeu à la main : `markdown.ts:103` (`trailingNode`) et `relations/service.ts:304` (test ajouté après la mesure : un lecteur reçoit 404 et non 403). Le premier relève de l'attribution de couverture par test de Stryker.
- Aucun bug suspecté.

## 2026-12-21 (plan 4, pièces jointes)

- **Mesure `p4`** : web 09:52 → 10:12, 293/431 (68,0 %) ; API 10:12 → 10:23, 349/455 (76,7 %). Plus mauvais : le formatage des tailles (aucun seuil Ko/Mo testé), le filtrage collage/dépôt du plugin d'envoi, les erreurs d'écriture du service.
- Tests écrits par quatre agents (deux à la fois, sans mesure), chaque mutant visé rejoué à la main. Nouveaux fichiers : `service-mutation.test.ts`, `serving.test.ts`, `attachments-mutations.test.tsx`, `markdown-attachments.test.tsx`, `use-format-size.test.tsx`.
- **Remesure `p4-after`** (12:02 → 12:32) : web 87,4 %, API 93,6 %. Le lot web n'incluait pas le nouveau `attachments-mutations.test.tsx` : liste de tests corrigée, **remesure `p4-after2`** (12:32 → 12:47) : web 383/430 (89,1 %).
- Deux kills annoncés par un agent ne tenaient pas au rejeu (`attachment-upload.ts:64` et `:132`) : le premier classé équivalent, le second tué par un cas ajouté.
- Incident : plus de 100 conteneurs Postgres de test laissés par des rejeux tués ont fait échouer Testcontainers (« Health check not healthy ») ; un agent a supprimé ceux de plus de 20 minutes.
- Deux bugs suspectés, consignés dans [to-decide.md](to-decide.md) : D1 (nom tronqué finissant par `.exe.`), D2 (corps multipart sans frontière de fin).

## 2026-12-23 / 2026-12-24 (plan 5, rôles et administration)

- **Mesure `p5`** (21:38 → 23:19) : permissions 26/26, web 146/214 (68,2 %), API rôles 495/596 (83,1 %), API console et authentification 312/358 (87,2 %).
- Tests écrits par trois agents, mutants rejoués à la main. Web : le client d'authentification n'avait aucun test unitaire. API : surtout des messages d'erreur jamais vérifiés et des droits retirés pendant l'attente du verrou d'espace.
- Un survivant a montré du code inutile : la vérification préalable du nom d'un rôle, couverte par l'index unique, a été supprimée.
- **Remesure** : web par fichiers (23:19 → 23:32), API par lignes survivantes (00:13 → 00:44).
- Un kill annoncé par un agent (`invitations/service.ts:316`) ne tenait pas à la mesure : mutant reclassé équivalent.
- Conteneurs Postgres laissés par les mutants expirés et les rejeux (26, puis 49, puis 8) : supprimés après vérification qu'aucun Vitest ne tournait.
- Course du harnais vue une fois en suite complète (740 tests verts mais sortie en erreur, `57P01`) : `pool.end()` rend la main avant la fermeture des connexions, que `DROP DATABASE … WITH (FORCE)` coupe alors. Corrigée ensuite : le harnais attend la fermeture réelle des connexions avant le `DROP`.
- Aucun bug suspecté.

## 2026-12-24 (plan 6, temps réel)

- **Mesure `p6`** (09:23 → 10:36) : web 393/482 (81,5 %), API 305/341 (89,4 %).
- Tests écrits par deux agents, mutants visés rejoués à la main. API : taille des messages du client, écriture sans espace, renommage vu d'un autre espace, échec du contrôle d'accès. Web : réouverture après une révocation, départ de la page, texte restauré, focus.
- Un survivant a montré une branche jamais atteinte dans `use-description-draft.ts` : supprimée.
- **Remesure `after`**, lignes survivantes seulement (11:12 → 11:40) : web 93,2 %, API 93,0 %. Une plage d'une ligne ne remesure pas un mutant sur plusieurs lignes : cinq survivants comptés à part.
- Le script de lots n'est pas sur le serveur : Stryker lancé directement, un lot à la fois, avec les mêmes réglages.
- Laissés par la première mesure : 30 conteneurs Postgres et 70 `stryker-setup-*.js`, supprimés.
- Aucun bug suspecté.

## 2026-12-27 (plan 7, lot A)

- **Mesure `p7a`** (00:46 → 01:45) : API 325/390 (83,3 %), web 358/434 (82,5 %).
- Web : `use-condition-field.ts` n'avait aucun test unitaire. API : surtout des messages d'erreur, et des droits perdus pendant l'attente d'un déplacement de projet.
- **Remesures** des lignes survivantes (01:48 → 02:14, puis 02:16 → 02:21 pour l'API) : API 91,0 %, web 98,2 %.
- Aucun bug suspecté.

## 2026-12-29 (plan 8, notifications)

- **Mesure `p8`** (15:25 → 16:29) : web 141/170 (82,9 %), API 416/455 (91,4 %).
- Un survivant a montré un test devenu creux : « deux instances » passait sans le verrou depuis que l'essai est noté avant l'envoi. Une seconde personne en attente le rend de nouveau utile.
- Tests ajoutés : personne retirée de la file sans bloquer la suivante, relectures de `refreshQueries`, une seule lecture de la tâche à l'ouverture, redirections proches de `/login`.
- **Remesure** des lignes visées (9 min), puis rejeu à la main des derniers : web 91,2 %, API 93,4 %.
- **Correctifs de relecture**, lots `*-fixes` (17:40 → 17:58) : web 81/97, API 96/110 ; après cinq tests ajoutés ou complétés, 86/97 et 101/110.
- Un survivant a montré un cas jamais testé : rendre à un membre l'accès à tous les projets doit lui laisser ses tâches.
- Aucun bug suspecté.
