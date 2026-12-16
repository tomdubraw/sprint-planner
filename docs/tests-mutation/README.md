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

Décisions ouvertes : [to-decide.md](to-decide.md) (0 ouverte).

## Méthode

1. Lots par section dans `batches/<section>.batches` (`nom | fichiers à muter | tests`).
2. Une mesure à la fois, concurrence 2 : depuis le dossier du paquet, `CONCURRENCY=2 TOOL=stryker TRACKING=<ce dossier> <skill>/scripts/run-batches.sh <ce dossier>/batches/<section>.batches <tag>`.
3. Score : `python3 <skill>/scripts/score.py reports/<lot>-<tag>.json --by-file` ; survivants : `--survivors <fichier>`.
4. Survivants triés : tests pour les trous, [equivalents.md](equivalents.md), [to-decide.md](to-decide.md).
5. Re-mesure des seuls lots touchés, sans mode incrémental, avec un nouveau tag.

`<skill>` = le dossier des scripts de lots (`run-batches.sh`, `score.py`). Les rapports JSON (`reports/`) ne sont pas versionnés.

:::warning
Stryker mute les sources **en place** pendant une mesure. Ne jamais lancer `run-batches.sh` avec un délai qui peut le tuer, ni éditer les sources pendant qu'il tourne. Après une interruption : `git status` ; restaurer les sources instrumentées (`// @ts-nocheck` en tête) et supprimer les `stryker-setup-*.js`.
:::

## Reprise

Plan 1 terminé côté mutation. Pour une branche suivante : re-mesurer les lots des fichiers modifiés avec un nouveau tag.
