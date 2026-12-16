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
