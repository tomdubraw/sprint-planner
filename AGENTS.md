# sprint-planner — consignes pour les agents

Outil de gestion de projet en sprints. Spec : `docs/superpowers/specs/`, plans d'implémentation : `docs/superpowers/plans/`.

## Structure

Monorepo pnpm :

- `apps/api` : API Fastify. Chaque domaine (`workspaces/`, `invitations/`, `projects/`, `tasks/`, `sprints/`, `views/`, `api-keys/`) sépare `routes.ts` (validation Zod, HTTP) et `service.ts` (règles métier). Les contrôles d'accès communs sont dans `http/access.ts`. `mcp/` porte le serveur MCP (`/api/mcp`) : chaque outil rejoue une route REST avec la clé d'API reçue, sans règle métier à lui.
- `apps/web` : React + Vite, TanStack Router/Query, client typé `openapi-fetch` généré depuis l'API (`src/api/openapi.json`, `src/api/schema.d.ts`).
- `apps/e2e` : tests Playwright de bout en bout. `stack.ts` démarre base, Mailpit, API et front ; `app.ts` porte les fixtures (`space` : un espace neuf par test) et les textes attendus, lus dans l'i18n du front.
- `packages/db` : schéma Drizzle, migrations, harnais Testcontainers.
- `packages/permissions` : rôles, permissions et `can()`, partagés entre l'API et le front.

## Commandes

| Action                                                 | Commande                                                                                            |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| Services locaux (Postgres sur 55432, Mailpit sur 8025) | `docker compose up -d`                                                                              |
| Migrations                                             | `pnpm db:migrate` ; nouvelle migration après un changement de schéma : `pnpm db:generate`           |
| API / front en dev                                     | `pnpm --filter @sp/api dev` (port 3000) / `pnpm --filter @sp/web dev` (port 5173, proxifie `/api`)  |
| Premier super-admin                                    | `SUPERADMIN_PASSWORD=… pnpm --filter @sp/api bootstrap-superadmin --email <e> --name <n>`           |
| Lint                                                   | `pnpm run lint` (Biome)                                                                             |
| Typecheck                                              | `pnpm typecheck`                                                                                    |
| Tests                                                  | `pnpm -r test` (Docker requis : les tests d'API tournent sur un vrai PostgreSQL via Testcontainers) |
| Tests e2e (Playwright)                                 | `pnpm --filter @sp/e2e e2e` (Docker requis ; pile neuve et jetable sur des ports à part)            |
| Navigateur des tests e2e, une fois par poste           | `pnpm --filter @sp/e2e exec playwright install --with-deps chromium`                                |
| Types du front après un changement de schéma de route  | `pnpm api:types`                                                                                    |

## Règles

- **TDD** : un test qui échoue avant tout code de production.
- **Tests d'API sur une vraie base**, jamais de base mockée. Vérifier le statut, le corps et l'état en base.
- **Accès** : chaque route vérifie session, appartenance à l'espace, accès au projet, permission. Ressource hors de portée → **404** ; action non permise sur une ressource visible → **403**.
- **Nouvelle route** : elle porte un `summary` (anglais, une phrase courte à l'impératif), repris dans `/api/openapi.json`. Une route qui donnerait un accès survivant à la révocation d'une clé d'API porte `refuseApiKeys` et `security: [{ session: [] }]`.
- **Corps d'erreur unique** : `{ "error": { "code", "message" } }` (sauf `/api/auth/*`, géré par better-auth).
- **Inscription sur invitation uniquement** : `createCredentialUser` est le seul chemin de création de compte.
- **Membres limités** : un acteur limité à certains projets n'accorde, ne modifie, ne retire ou ne révoque rien au-delà de son propre périmètre.
- **Sprints clôturés figés** : les tâches d'un sprint clôturé ne se déplacent plus (409) et restent dans une colonne terminée.
- **Front** : aucune chaîne visible en dur ; tout passe par i18next, avec les mêmes clés dans `fr-FR` et `en-US`.
- **Rangs** : rangs fractionnaires triés en `COLLATE "C"`, départage par `id`.

## Tests de mutation

StrykerJS, mesuré par lots ; suivi dans `docs/tests-mutation/`. Stryker modifie les sources **en place** pendant une mesure : ne pas éditer pendant qu'il tourne, et ne pas l'interrompre par un délai. Après une interruption, restaurer les sources instrumentées (`// @ts-nocheck` en tête) et supprimer les `stryker-setup-*.js`.

## Git

Messages de commit au format Conventional Commits (`feat(web): …`, `fix(api): …`, `test: …`, `docs: …`).
