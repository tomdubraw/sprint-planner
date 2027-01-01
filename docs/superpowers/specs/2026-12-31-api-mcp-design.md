# API publique et MCP : conception

Spec générale : `2026-12-15-sprint-planner-design.md`, §4.9.

## Intention

Laisser un script ou un agent IA faire ce que je fais dans l'interface, avec mes droits exactement, et pouvoir lui couper l'accès à tout moment.

## Hors périmètre

- Droits par clé (lecture seule, limitée à un projet), date d'expiration.
- Limitation du nombre de requêtes, webhooks, versions d'API (`/v1`).
- OAuth pour le MCP : les clients qui n'acceptent pas d'en-tête `Authorization` ne sont pas pris en charge.
- Serveur MCP local (`stdio`), ressources et prompts MCP.
- Page de documentation interactive : le document OpenAPI s'ouvre dans l'outil de son choix.

## Clés d'API

- Une clé est **personnelle** : elle agit avec les droits et l'accès aux projets de son propriétaire, relus à chaque requête. Un rôle réduit, un projet retiré ou un compte désactivé s'appliquent aussitôt.
- Page `/settings/api-keys`, ouverte depuis le menu du compte : créer (un nom), lister (nom, début de la clé, création, dernière utilisation), régénérer ou révoquer avec confirmation.
- La clé complète n'est montrée **qu'une fois**, à la création ou à la régénération. La base n'en garde que l'empreinte SHA-256 et le début affiché.
- Format : `sp_` suivi de 32 octets aléatoires en base64url. Envoi : `Authorization: Bearer sp_…`.
- Sur les routes ouvertes aux clés, une requête qui présente un en-tête `Bearer` est jugée sur cette clé seule : inconnue ou révoquée, elle reçoit 401, même si un cookie de session est présent. Les autres schémas (`Basic` d'un proxy) sont ignorés.
- Une clé ouvre l'API REST, **sauf ce qui donnerait un accès qu'on ne verrait pas en la révoquant** : gestion des clés, console d'administration, création d'un espace, transfert de propriété. Ces routes répondent 403 à une clé.
- Inviter quelqu'un ou changer un rôle par clé reste possible, avec les droits du propriétaire : le résultat se voit et se retire sur la page des membres.
- Les routes `/api/auth/*`, l'acceptation d'une invitation et le flux temps réel (WebSocket) ne connaissent que la session.
- Révoquer supprime la ligne : effet dès la requête suivante.
- Régénérer garde la ligne (nom, date de création) et en remplace la valeur : l'ancienne clé est refusée dès la requête suivante, sans période de recouvrement. « Dernière utilisation » repart à zéro, pour voir quand la nouvelle sert. Si la réponse se perd, la page prévient que la clé ne fonctionne peut-être plus.
- La page annonce le compte qu'elle affiche quand elle liste ou crée des clés : si un autre compte s'est connecté depuis un autre onglet, l'API répond 409 et la page passe à ce compte.
- « Dernière utilisation » est tenue à la minute près, pour ne pas écrire à chaque requête.
- Désactiver un compte suspend ses clés ; le réactiver les rend. **Un nouveau mot de passe les supprime toutes**, dans la même transaction, comme il ferme déjà les sessions : c'est le geste de reprise d'un compte volé, une clé posée par l'intrus ne doit pas y survivre, même demandée au même instant.

## OpenAPI

- `/api/openapi.json`, public, généré depuis le code : chaque opération a un résumé et un domaine, ses vrais statuts (201, 204), le corps d'erreur unique, et l'authentification qu'elle demande. L'envoi et le téléchargement des pièces jointes y sont décrits.
- L'adresse du serveur est celle de l'application (`APP_URL`).

## MCP

- Point d'entrée `/api/mcp`, en HTTP (« Streamable HTTP »), sans état. Il exige une clé d'API : le cookie de session n'y suffit pas. Une origine étrangère est refusée (403), comme le protocole le demande.
- Chaque outil appelle l'API REST avec la clé reçue : mêmes contrôles, mêmes erreurs, mêmes signaux temps réel et notifications que dans l'interface.
- Une erreur de l'API devient un résultat d'outil en erreur, avec son code et son message, pour que l'agent puisse corriger.
- Un argument inconnu est refusé, jamais ignoré : l'agent croirait sinon avoir fait ce qu'il n'a pas fait.
- Les réponses restent courtes : listes par pages, descriptions seulement dans `get_task`.
- Outils, un par action de la spec générale :

| Domaine | Outils |
|---|---|
| Se repérer | `list_workspaces`, `list_projects`, `get_project` (colonnes, sprints, labels, membres, et moi) |
| Lire | `list_tasks` (vue backlog ou vue board), `search_tasks`, `get_task`, `list_comments`, `get_sprint` |
| Tâches | `create_task`, `update_task` (assigner compris), `move_task_on_board` (statut, ordre), `move_task_in_backlog` (sprint, ordre), `add_comment` |
| Sprints | `create_sprint`, `plan_tasks` (ranger plusieurs tâches), `start_sprint`, `close_sprint` |

- Aucun outil ne supprime ni n'administre.
- Modifier une description exige la version lue : le contrôle de conflit de l'interface reste entier.

| Approche | Pour | Contre |
|---|---|---|
| **Point d'entrée HTTP dans l'API, outils qui rejouent les routes REST** (retenue) | Rien à installer ; une seule règle de droits ; toujours à la version du serveur | Pas de client limité à `stdio` |
| Paquet séparé lancé en local | Marche avec tout client | À publier, installer et tenir à jour chez chacun |
| Outils branchés directement sur les services | Un appel de moins | Contrôles d'accès des routes à refaire |

## Interface

La page des clés donne les commandes prêtes à coller pour Claude Code, l'adresse du serveur MCP pour les autres clients et un lien vers le document OpenAPI. Les commandes ne contiennent jamais la clé : elles la demandent en saisie masquée et la passent par une variable d'environnement, pour qu'elle ne reste ni dans l'historique du terminal, ni dans la configuration du client.
