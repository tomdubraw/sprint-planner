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

## Vérifications

```sh
pnpm test
pnpm typecheck
pnpm run lint
```

## Crédits

Interface inspirée de [Kaneo](https://github.com/usekaneo/kaneo) (MIT).
