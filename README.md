# Sprint Planner

Gestionnaire de tâches avec sprints numérotés : backlog, planification par glisser-déposer, board du sprint actif, clôture avec report des tâches inachevées. Inscription sur invitation uniquement, rôles par espace et accès par projet.

## Démarrer en local

```sh
cp .env.example .env
docker compose up -d            # PostgreSQL (port 55432) et Mailpit
pnpm install
pnpm db:migrate
SUPERADMIN_PASSWORD=… pnpm --filter @sp/api bootstrap-superadmin --email vous@exemple.fr --name "Vous"
pnpm --filter @sp/api dev       # API
pnpm --filter @sp/web dev       # interface sur http://localhost:5173
```

## API et MCP

Un script ou un agent IA agit avec une **clé d'API** personnelle, créée sur la page « Clés d'API » du menu du compte (`/settings/api-keys`). Elle n'est affichée qu'une fois.

- La clé a exactement les droits et l'accès aux projets de son propriétaire, relus à chaque requête. **Celle d'un super-admin agit comme propriétaire dans tous les espaces**.
- Une clé ne permet ni de gérer les clés, ni d'ouvrir la console d'administration, ni de créer un espace, ni d'en transférer la propriété, ni de suivre le flux temps réel.
- La régénérer garde son nom et remplace sa valeur : l'ancienne cesse aussitôt de fonctionner.
- La révoquer coupe l'accès dès la requête suivante. Désactiver le compte suspend ses clés, un nouveau mot de passe les supprime toutes.

**API REST** : la clé s'envoie dans l'en-tête `Authorization: Bearer sp_…`. Le document OpenAPI est servi par l'application sur `/api/openapi.json`.

**MCP** : le serveur répond en HTTP (« Streamable HTTP ») sur `/api/mcp`, avec le même en-tête. Ses outils lisent les espaces, projets, tâches, commentaires et sprints, créent, modifient et déplacent des tâches, les commentent, créent, démarrent et terminent des sprints. Aucun ne supprime ni n'administre. Les clients qui n'acceptent pas d'en-tête `Authorization` (OAuth seul) ou limités à `stdio` ne sont pas pris en charge.

Pour Claude Code, lancer ces deux commandes l'une après l'autre. La première demande la clé sans l'afficher :

```sh
read -rs SPRINT_PLANNER_KEY && export SPRINT_PLANNER_KEY
```

```sh
claude mcp add --transport http sprint-planner http://localhost:5173/api/mcp --header 'Authorization: Bearer ${SPRINT_PLANNER_KEY}'
```

La page des clés donne ces commandes avec l'adresse de l'instance. La clé n'est pas enregistrée : la variable doit exister à chaque démarrage de Claude Code.

## Vérifications

```sh
pnpm test
pnpm typecheck
pnpm run lint
```

## Crédits

Interface inspirée de [Kaneo](https://github.com/usekaneo/kaneo) (MIT).
