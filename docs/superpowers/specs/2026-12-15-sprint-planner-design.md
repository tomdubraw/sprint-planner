# Cahier des charges — sprint-planner

Date : 2026-12-15
Statut : à valider
Inspiration fonctionnelle : [Kaneo](https://github.com/usekaneo/kaneo) (licence MIT)

Légende : les points marqués **[proposition]** sont des choix faits lors de la rédaction, non validés explicitement ; ils sont modifiables.

---

## 1. Intention

Outil de gestion de projet en sprints, alternative légère à Jira, pour une équipe qui veut ouvrir certains projets à des personnes extérieures (clients, partenaires). Kaneo couvre l'essentiel du besoin mais n'a pas de sprints, pourtant indispensables au flux de travail visé : dans le backlog, on crée des sprints numérotés (1, 2, 3…) et on y range directement des tâches. Contourner le manque avec une « tâche sprint » et des sous-tâches est trop lourd au quotidien.

L'outil sert deux publics :

- **l'équipe**, qui organise son travail en sprints ;
- **les clients** qui le souhaitent, invités dans des espaces partagés avec l'équipe.

Le projet est un outil réécrit en TypeScript, qui reprend de Kaneo les idées et, ponctuellement, des morceaux de code.

## 2. Objectifs, non-objectifs, anti-objectifs

**Objectifs**

- Planifier en sprints depuis le backlog, puis exécuter sur un board limité au sprint actif.
- Ouvrir un espace à un client sans outil à part, avec des droits adaptés à son rôle.
- Laisser un agent IA piloter le board (via MCP et l'API).
- Aller vite : périmètre v1 serré, reprise de code Kaneo quand c'est rentable.

**Non-objectifs (v1)**

- Story points, vélocité, burndown chart.
- Sprints couvrant plusieurs projets.
- Contenu caché aux clients (commentaires internes, champs invisibles).
- Calendrier, Gantt, suivi du temps, tâches récurrentes.
- Intégrations Git (GitHub, GitLab) et chat (Slack, Discord…), webhooks sortants.
- Import Jira, vues publiques, application mobile.
- Système de plugins.

**Anti-objectifs** (ce qui rendrait le projet raté même s'il fonctionne)

- Reproduire la complexité de Jira : écrans de configuration partout, schémas de workflow, types de tickets multiples.
- Que l'outil devienne le projet : une v1 qui ne sort pas parce que le périmètre gonfle.
- Spammer le serveur SMTP ou les boîtes mail.
- Un client qui voit un projet auquel il n'a pas accès.

## 3. Utilisateurs et organisation

- **Instance** : l'unique déploiement, qui contient tous les utilisateurs (équipe et clients). Les **super-admins** de l'instance ont la vue globale : tous les espaces, tous les utilisateurs.
- **Espace de travail** : conteneur d'équipe. Exemples : un espace « Équipe » interne, et des espaces partagés avec un ou plusieurs clients. Un utilisateur ne voit que les espaces dont il est membre ; il ignore l'existence des autres espaces et des personnes qui n'en font pas partie.
- **Projet** : appartient à un espace ; contient tâches, backlog, sprints, colonnes, champs personnalisés.
- **Membre** : un utilisateur dans un espace, avec un rôle et un périmètre de projets.
- Un même utilisateur peut appartenir à plusieurs espaces.
- **Entrée sur l'instance : sur invitation uniquement.** Pas d'inscription libre. Seuls les super-admins créent des espaces ; un client ne peut pas en créer.
- **Annuaire** : dans un espace, un membre voit les autres membres de cet espace, mais **seulement leur nom et leur avatar**. Les adresses e-mail ne sont visibles que des admins de l'espace et des super-admins. Les personnes extérieures à l'espace sont invisibles, que ce soit dans les sélecteurs d'assignation, la recherche, les mentions ou l'historique.
  - Comme auteur d'un commentaire ou d'une ligne d'historique, une personne extérieure apparaît « un membre », et un super-admin extérieur à l'espace « un administrateur » ; ni l'un ni l'autre n'est nommé.

Le partage avec les clients est **« open bar » selon le rôle** : un client interagit normalement avec l'outil, dans les limites de son rôle et des projets auxquels il a accès.

⚠️ Conséquence à connaître : comme rien n'est masqué en v1, tout ce qui est écrit dans un projet accessible à un client lui est visible (commentaires compris).

## 4. Périmètre fonctionnel v1

### 4.1 Espaces et projets

- Créer, renommer, supprimer un espace (suppression réservée au propriétaire).
- Créer, renommer, archiver, supprimer un projet.
- Chaque projet a une **clé courte** (ex. `WEB`) ; les tâches sont numérotées par projet : `WEB-12`. **[proposition]**, comme dans Jira, pour référencer les tâches à l'oral et dans les commits.
- **Tous les projets fonctionnent en sprints** ; pas de mode kanban continu en v1. **[proposition]** : un projet « Demandes » qui sert de boîte d'entrée client n'a simplement jamais de sprint ; les demandes restent dans son backlog jusqu'à ce que l'équipe les déplace vers un projet de travail. Un seul mode = un seul modèle de board à construire et à tester.
- Déplacer une tâche vers un autre projet : elle retourne dans le backlog du projet cible, prend un nouveau numéro, et perd son assigné s'il n'a pas accès au projet cible.

### 4.2 Backlog et sprints (cœur du besoin)

**Modèle**

- Un sprint appartient à un projet.
- Champs : numéro (auto-incrémenté par projet), nom (par défaut « Sprint N », modifiable), objectif (texte, optionnel), date de début, date de fin, statut.
- Statuts : `planifié` → `actif` → `clôturé`.
- **Un seul sprint actif par projet.**
- Une tâche appartient à 0 ou 1 sprint. Pas de sprint = elle est dans le backlog.
- Durée par défaut d'un sprint : réglage du projet, 2 semaines par défaut. **[proposition]**

**Écran Backlog**

Une seule page, de haut en bas :

```
┌ Sprint 4 · actif · 02/12 → 16/12 · « Livrer l'export PDF »   [Clôturer] ┐
│  WEB-31  Export PDF des factures            ● En cours   @marie       │
│  WEB-35  Corriger l'en-tête                 ● À faire                 │
└───────────────────────────────────────────────────────────────────────┘
┌ Sprint 5 · planifié · 16/12 → 30/12                       [Démarrer]  ┐
│  WEB-40  …                                                             │
└───────────────────────────────────────────────────────────────────────┘
┌ Sprint 6 · planifié                                                   ┐
│  (vide — glisser des tâches ici)                                       │
└───────────────────────────────────────────────────────────────────────┘
  [+ Créer un sprint]
┌ Backlog (42)                                               [+ Tâche]  ┐
│  WEB-41  …                                                             │
└───────────────────────────────────────────────────────────────────────┘
  Sprints clôturés (3) ▸        (repliés, lecture seule)
```

- Créer un sprint en un clic (`+ Créer un sprint`) ; il prend le numéro suivant et des dates proposées à partir de la fin du dernier sprint.
- Glisser-déposer une tâche entre le backlog et n'importe quel sprint non clôturé, et entre sprints ; réordonner les tâches à l'intérieur de chaque section.
- Créer une tâche directement dans un sprint ou dans le backlog.
- Sélection multiple + « Déplacer vers… » pour ranger plusieurs tâches d'un coup.
- Chaque section de sprint affiche son nombre de tâches, et combien sont terminées.
- Les filtres du projet (§4.6) s'appliquent aussi au backlog.

**Démarrer un sprint**

- Possible seulement s'il n'y a pas déjà un sprint actif dans le projet. N'importe quel sprint planifié peut être démarré, pas forcément le premier de la liste.
- Une fenêtre confirme le nom, l'objectif et les dates (préremplies).
- À partir de là, le board du projet affiche ce sprint.
- Les dates sont **indicatives** : rien ne démarre ni ne se clôture automatiquement. Un sprint actif dont la date de fin est passée est signalé (« en retard de N jours »).

**Modifier, supprimer un sprint** **[proposition]**

- Un sprint planifié ou actif peut être renommé, et son objectif et ses dates modifiés.
- Un sprint planifié peut être supprimé : ses tâches retournent dans le backlog (confirmation qui indique combien).
- Un sprint actif ne peut pas être supprimé : il faut le clôturer.
- Un sprint clôturé ne peut être ni modifié ni supprimé.
- Toutes les transitions (démarrer, clôturer avec déplacement des tâches) sont atomiques côté serveur.

**Clôturer un sprint**

- Une fenêtre récapitule : X tâches terminées, Y non terminées.
- Pour les tâches non terminées, on choisit une destination : **le sprint planifié suivant** (proposé par défaut s'il existe), **un nouveau sprint** créé à la volée, ou **le backlog**. S'il n'y a aucune tâche non terminée, la fenêtre se réduit à une confirmation.
- Les tâches terminées restent rattachées au sprint clôturé.
- **Historique** : à la clôture, on enregistre un instantané (chaque tâche du sprint, sa colonne, terminée ou non). Le sprint clôturé affiche cet instantané, même pour les tâches reportées ensuite ailleurs.
- Un sprint clôturé est en lecture seule et reste consultable.
- « Terminée » = la tâche est dans une colonne marquée comme « terminé » dans le workflow (§4.3).

**Sous-tâches et sprints** **[proposition]**

- Une sous-tâche suit toujours le sprint de sa tâche parente (comme dans Jira) ; on ne la range pas séparément. Déplacer la parente déplace ses sous-tâches. Le droit de déplacer la parente suffit, y compris en portée « les miennes » : rien n'est perdu.
- Supprimer la parente supprime ses sous-tâches (comme Jira avec `deleteSubtasks`), à condition que l'acteur puisse supprimer chacune d'elles : en portée « les miennes », une sous-tâche d'un autre auteur bloque la suppression (403, message explicite dans l'interface).
- Les compteurs du sprint et la fenêtre de clôture comptent les tâches parentes, pas les sous-tâches.
- À la clôture, une parente compte comme **terminée seulement si elle et toutes ses sous-tâches le sont**. Sinon elle est reportée avec toutes ses sous-tâches, même si elle est elle-même dans une colonne « terminé » ; la fenêtre de clôture signale ce cas (« WEB-31 : terminée mais 2 sous-tâches ouvertes »). Rien n'est donc bloqué dans un sprint en lecture seule, et l'instantané garde l'historique.
- Passer une parente en « terminé » alors que des sous-tâches sont ouvertes : avertissement, pas de blocage.

**Board quand aucun sprint n'est actif** : écran vide qui invite à démarrer le prochain sprint planifié ou à aller dans le backlog.

**Ce qui n'est pas fait en v1** : story points, vélocité, burndown, sprint multi-projets. Les story points pourront venir plus tard via un champ personnalisé de type nombre plus un total par sprint, sans changer le modèle.

### 4.3 Board et liste

- **Board kanban** : colonnes = statuts du projet, configurables (ajouter, renommer, réordonner, supprimer, marquer comme « terminé »). Colonnes par défaut : À faire, En cours, En revue, Terminé. **[proposition]**
- **Règles des colonnes** **[proposition]** :
  - le statut d'une tâche est une référence vers une colonne de son projet (pas un texte libre) : renommer une colonne ne touche pas les tâches ;
  - un projet a toujours au moins une colonne « terminé » et au moins une colonne non terminée ; plusieurs colonnes « terminé » sont permises ;
  - supprimer une colonne qui contient des tâches oblige à choisir la colonne où elles vont ;
  - une tâche créée (backlog ou sprint) prend la première colonne non terminée.
- Le board affiche **uniquement les tâches du sprint actif**.
- Glisser une carte entre colonnes change son statut ; réordonner dans une colonne.
- Cartes : numéro, titre, assigné, priorité, labels, nombre de sous-tâches, champs personnalisés remplis.
- Les sous-tâches apparaissent comme des cartes à part, avec la référence de leur parente. **[proposition]**
- **Vue Liste** : mêmes tâches en tableau, triable par colonne.
- Choix Board / Liste mémorisé par utilisateur et par projet.

### 4.4 Tâches

- Champs : titre, description (éditeur riche), statut, priorité (aucune, basse, moyenne, haute, urgente), assigné (un seul), dates de début et d'échéance, labels, sprint, champs personnalisés.
- **Sous-tâches** : des tâches à part entière (statut, assigné), liées à une tâche parente ; un seul niveau. **[proposition]**
- **Relations** : « lié à » et « bloque / bloqué par ». Purement informatives : une tâche bloquée peut quand même être déplacée ; sa carte affiche un indicateur tant que la tâche bloquante n'est pas terminée.
  - Créer ou retirer une relation demande le droit de modifier la tâche d'où l'on part, pas celui de modifier l'autre : en portée « les miennes », on peut marquer bloquée la tâche d'un autre (l'effet se limite à l'indicateur et à une ligne d'historique).
  - « Bloque / bloqué par » est refusé entre une parente et ses sous-tâches : la parente n'est terminée qu'avec toutes ses sous-tâches, l'indicateur ne pourrait jamais disparaître. « Lié à » reste permis.
- **Champs personnalisés** par projet : texte, nombre, date, liste à choix unique ou multiple, case à cocher ; option « obligatoire ».
- **Labels** : partagés à l'échelle de l'espace (comme Kaneo), avec une couleur.
- **Commentaires** : ajout, modification et suppression de ses propres commentaires ; même éditeur riche que la description.
- **Pièces jointes** : glisser-déposer ou coller dans l'éditeur ; les images s'affichent dans le texte, les autres fichiers en liste. Taille maximale configurable.
- **Historique d'activité** de la tâche (qui a changé quoi, quand).
- Suppression d'une tâche avec confirmation.

### 4.5 Rôles, droits et accès

**Rôle d'instance** : super-admin. Il crée et supprime les espaces, voit et administre tous les espaces et tous les utilisateurs (désactiver un compte, réinitialiser l'accès), et règle l'instance (SMTP, envoi groupé, stockage, SSO).

**Rôles d'espace**

| Rôle | Par défaut | Modifiable |
|---|---|---|
| Propriétaire | Tout, y compris supprimer l'espace et transférer la propriété | Non (fixe) |
| Admin | Gérer projets, membres, rôles, réglages, sprints, tâches | Oui |
| Éditeur | Utiliser l'outil normalement : tâches, sprints, commentaires, labels | Oui |
| Lecteur | Lecture seule | Oui |

- **Rôles personnalisés** : un admin compose un rôle à partir de permissions unitaires (voir l'exemple « Client demandeur » sous le tableau).
- **Accès par projet** : chaque membre a accès à « tous les projets » ou à une sélection. Le rôle définit *ce que* la personne peut faire, l'accès définit *où*. Le propriétaire voit toujours tout.
- Un membre limité ne voit que ses projets partout : board, backlog, recherche, notifications, « Mes tâches », API, MCP.
- Un membre limité voit tout de même tous les membres de l'espace (nom et avatar), conformément à l'annuaire (§3).
- On ne peut assigner une tâche qu'à quelqu'un qui a accès au projet.

**Permissions unitaires** (base de départ, à affiner) :

| Ressource | Actions |
|---|---|
| Espace | lire, modifier les réglages, supprimer |
| Membre | inviter, changer le rôle, changer l'accès, retirer |
| Rôle | gérer |
| Projet | créer, modifier (colonnes, champs, réglages), supprimer |
| Sprint | créer / modifier, démarrer, clôturer, supprimer |
| Tâche | lire, créer dans le backlog, créer dans un sprint, modifier, déplacer (statut / sprint), assigner, supprimer |
| Commentaire | créer, modifier, supprimer |
| Label | créer, modifier, supprimer |

- **Portée « les miennes » / « toutes »** pour les tâches et les commentaires : les actions *modifier*, *déplacer* et *supprimer* s'accordent soit sur les seuls éléments dont l'utilisateur est l'auteur, soit sur tous. Exemple « Client demandeur » : créer dans le backlog, modifier et supprimer *ses* tâches, commenter, modifier et supprimer *ses* commentaires. L'auteur d'une tâche est celui qui l'a créée ; ça ne change pas si elle est réassignée.

- Les droits sont **vérifiés côté serveur sur chaque route**, et le front masque les actions non autorisées à partir des mêmes règles (endpoint qui renvoie les capacités de l'utilisateur, comme `GET /workspace/{id}/capabilities` chez Kaneo).
- **Invitations** par e-mail avec rôle et accès aux projets ; liste des invitations en attente, annulation, renvoi.

### 4.6 Recherche et filtres

- Recherche plein texte : titre, description, numéro (`WEB-12`).
- Filtres : statut, assigné, priorité, labels, sprint, dates, champs personnalisés ; opérateurs « est » / « n'est pas ».
- Filtres affichés en puces au-dessus des tâches ; ils s'appliquent au board, à la liste et au backlog.
- **Filtres sauvegardés** : par utilisateur et par projet. **[proposition]**
- Page « Mes tâches » : les tâches assignées à l'utilisateur, tous projets confondus.

### 4.7 Notifications

**Dans l'interface** : cloche avec compteur de non-lus, liste des notifications, marquer comme lue / tout marquer comme lu, clic = ouvrir la tâche.

**Événements notifiés** **[proposition]** :

- on m'assigne une tâche ;
- commentaire sur une tâche que j'ai créée, qui m'est assignée, ou sur laquelle j'ai commenté ;
- changement de statut d'une tâche qui m'est assignée ou que j'ai créée ;
- un sprint de mes projets démarre ou est clôturé.

**Par e-mail, sans spammer le SMTP** :

- Réglage d'instance : **mode groupé** — les notifications d'un utilisateur s'accumulent et partent en **un seul e-mail récapitulatif toutes les N minutes** (N configurable, ex. 15). **[proposition]** : valeur par défaut 15 minutes.
- Réglage d'instance : plafond d'e-mails par utilisateur et par heure, et débit maximal d'envoi global.
- Une notification déjà lue dans l'interface avant l'envoi du récapitulatif n'est pas envoyée par e-mail. **[proposition]**
- Préférences utilisateur : activer / couper l'e-mail, choisir les événements, choisir les espaces concernés.
- Envoi par une file de traitement (pas dans la requête HTTP), avec reprise en cas d'échec.

### 4.8 Temps réel

- Les changements des autres (création, déplacement, modification de tâches, sprints, commentaires) apparaissent sans recharger la page, sur le board, la liste, le backlog et la fiche tâche.
- Un utilisateur ne reçoit que les événements des projets auxquels il a accès ; un retrait d'accès coupe immédiatement le flux.
- **Modifications simultanées** **[proposition]** : les modifications se font champ par champ, et le dernier qui enregistre gagne. Pour la description, on contrôle la version : si quelqu'un l'a modifiée entre-temps, l'enregistrement est refusé et l'utilisateur voit la version récente avec son texte conservé, pour fusionner à la main. Pas d'édition collaborative en direct en v1.

### 4.9 API REST et MCP

- **API REST** complète (tout ce que fait le front passe par elle), documentée en **OpenAPI** générée depuis le code.
- **Clés d'API** personnelles : créer, nommer, révoquer ; une clé agit avec les droits et l'accès aux projets de son propriétaire.
- **Serveur MCP** pour piloter le board par un agent IA. Outils minimum :
  - lister espaces, projets, colonnes, sprints, labels, membres ;
  - lister / chercher / lire des tâches ;
  - créer, modifier, déplacer (statut, sprint, ordre), assigner une tâche ;
  - créer un sprint, y ranger des tâches, le démarrer, le clôturer (avec la destination des tâches non terminées) ;
  - commenter.
- Le MCP passe par l'API REST et s'authentifie avec une clé d'API ; il est donc soumis exactement aux mêmes droits. **[proposition]**

### 4.10 Authentification

- E-mail + mot de passe (avec réinitialisation). Le compte est créé en acceptant une invitation.
- SSO : **OIDC générique**, configurable par le super-admin (URL de l'émetteur, client id/secret). Tout fournisseur OIDC convient (ex. Authentik, Keycloak). Autres fournisseurs (Google, Microsoft, GitHub) hors v1 ; un annuaire client passe aussi par OIDC.
- **Identité SSO** : une identité externe est identifiée par le couple stable `(émetteur iss, sujet sub)` du fournisseur, jamais par l'adresse e-mail seule (un e-mail peut changer, et un fournisseur ne fait pas autorité sur les adresses d'un autre).
- **Rattachement d'une identité SSO à un compte**, deux voies seulement :
  1. **explicite** : l'utilisateur, déjà connecté à son compte, lie lui-même son identité SSO depuis ses réglages ;
  2. **préautorisé** : le super-admin associe un fournisseur à une liste de domaines e-mail qu'il contrôle (ex. un fournisseur OIDC ↔ `@exemple.fr`). Pour ces domaines seulement, une première connexion SSO avec un e-mail vérifié se rattache au compte ou à l'invitation correspondante.
- Le SSO ne contourne pas l'invitation : sans rattachement existant, une connexion SSO n'aboutit que via la voie préautorisée et une invitation en attente ou un compte existant.
- Tests obligatoires : un fournisseur B ne peut ni se connecter à un compte rattaché au fournisseur A, ni rattacher un compte d'un domaine qui ne lui est pas préautorisé, même avec un e-mail « vérifié » identique.
- Sessions : liste des appareils connectés, déconnexion à distance.

### 4.11 Langues

- Interface en français et en anglais ; langue choisie par l'utilisateur, sinon celle du navigateur.
- Aucun texte en dur dans les composants ; toutes les chaînes passent par des clés de traduction.
- E-mails traduits dans la langue du destinataire.

## 5. Choix techniques

| Sujet | Choix |
|---|---|
| Langage | TypeScript partout |
| Organisation | Monorepo pnpm workspaces : `apps/api`, `apps/web`, `packages/*` (schéma de base, permissions, client d'API, MCP, e-mails) |
| API | **Fastify**, validation par schémas Zod (`fastify-type-provider-zod`), doc via `@fastify/swagger` |
| Temps réel | `@fastify/websocket`, un canal par projet. **[proposition]** diffusion en mémoire pour une instance unique, adaptateur Redis prévu si on passe à plusieurs instances (même approche que Kaneo, `apps/api/src/ws/`) |
| Base | PostgreSQL + Drizzle ORM (migrations versionnées) |
| Auth | better-auth (mot de passe, SSO, clés d'API), monté dans Fastify |
| Front | React + Vite, TanStack Query, drag & drop avec dnd-kit |
| Client d'API côté front | Généré depuis la spec OpenAPI (outil au choix du constructeur) |
| Fichiers | **[proposition]** abstraction de stockage : disque local par défaut, S3 compatible (MinIO…) en option |
| E-mails | SMTP, envoi par une file de jobs en base ou Redis (au choix du constructeur) |
| Tests | Vitest ; tests d'intégration de l'API sur un vrai PostgreSQL |
| Déploiement | Une instance auto-hébergée ; Docker Compose (API, web, PostgreSQL) |

**Ordres de grandeur visés** **[proposition]** : moins de 200 utilisateurs, quelques dizaines d'espaces, jusqu'à 20 000 tâches par projet, pièces jointes jusqu'à 25 Mo chacune (configurable). La recherche plein texte de PostgreSQL suffit à cette échelle ; le backlog et la liste sont paginés ou virtualisés.

**Exigences transverses**

- Chaque route vérifie authentification, accès au projet et permission ; un test d'intégration par permission sensible. En particulier :
  - un membre limité ne voit jamais un projet hors de son périmètre, ni par l'API, ni par le temps réel, ni par la recherche, ni par le MCP ;
  - un utilisateur ne voit jamais un espace dont il n'est pas membre, ni une personne extérieure à ses espaces ;
  - un non-admin ne reçoit jamais l'adresse e-mail d'un autre membre dans une réponse d'API.
- Lint, typecheck et tests passent en CI avant chaque fusion.
- Pièces jointes servies par des URLs signées et temporaires, ou par une route qui vérifie l'accès au projet ; jamais d'URL publique permanente. Types exécutables refusés. **[proposition]**
- Historique d'activité conservé sans limite de durée en v1 ; sauvegardes quotidiennes de PostgreSQL et du stockage de fichiers. **[proposition]**

## 6. Ce qu'on reprend de Kaneo

Kaneo est sous licence MIT : on peut reprendre son code à condition de **conserver sa mention de copyright et le texte de la licence** (fichier `THIRD_PARTY_NOTICES` à la racine du repo, et mention en tête des fichiers repris).

Rien ne se reprend « tel quel » : Kaneo n'a pas de sprints, son API est en Hono, et une bonne partie de son code dépend de son propre contrat d'API. Chaque reprise passe par une vérification et une adaptation.

| Élément Kaneo | Où | Reprise | Travail à prévoir |
|---|---|---|---|
| Schéma de base (tâches, projets, colonnes, labels, commentaires, relations, champs personnalisés, membres, rôles, accès par projet, invitations, notifications, fichiers, clés d'API) | `apps/api/src/database/schema.ts` | À adapter | Ajouter la table `sprint` et `task.sprint_id`, retirer ce qui est hors périmètre (facturation, intégrations, plugins, suivi du temps, récurrence) |
| Logique métier des routes | `apps/api/src/*/controllers/` | À adapter | Peu liée à Hono (ex. `move-task.ts` n'importe que `HTTPException`) ; remplacer les erreurs Hono par les nôtres, ajouter les règles de sprint |
| Modèle de permissions | `packages/permissions/` | À adapter | Il décrit les ressources de Kaneo ; ajouter le sprint et les actions de §4.5 |
| Diffusion temps réel | `apps/api/src/ws/` | À adapter | Transposer sur `@fastify/websocket` |
| Serveur MCP | `packages/mcp/` | À adapter | Lié au contrat de l'API Kaneo (ex. `task-helpers.ts` construit le corps de `PUT /api/task/:id`) ; à réécrire sur l'API du projet, ajouter les outils de sprint |
| Couche réseau du front | `apps/web/src/fetchers/`, `packages/libs/` | Non reprise | Dépend du client RPC Hono (`hc<AppType>`) ; remplacée par un client généré depuis l'OpenAPI |
| Composants du front | `apps/web/src/components/`, `packages/editor/` | Au cas par cas | Candidats : board avec dnd-kit, éditeur de description, puces de filtres, sélecteurs (assigné, labels, priorité). Chaque composant est audité avant reprise (dépendances aux types et hooks de Kaneo) |
| Traductions | `i18n/en-US.json`, `i18n/fr-FR.json` | Au cas par cas | Reprendre les libellés utiles, pas les clés en bloc |

## 7. Approches envisagées

**Comment obtenir des sprints**

| Approche | Résumé | Décision |
|---|---|---|
| Contribuer à Kaneo | Proposer les sprints en amont | Écartée : demande ouverte depuis 2 mois sans validation ([feedback #78](https://feedback.kaneo.app/requests/78)) ; deux PR de sprints déjà fermées (#2014, #2243) ; le produit assume aujourd'hui de ne pas avoir de sprints |
| Plugin Kaneo | Vue « Sprints » via `@kaneo/plugin-sdk` | Écartée : le board natif ne peut pas être filtré sur le sprint actif ; on reste dépendant de la feuille de route de Kaneo |
| Fork de Kaneo | Copier et modifier le cœur | Écartée : environ 200 commits par mois en amont, le fork dérive vite ; on embarque tout ce qui ne sert pas |
| **Réécriture inspirée de Kaneo** | Outil propre, reprise ponctuelle de code | **Retenue** : outil taillé pour le besoin, périmètre et stack maîtrisés |

**Framework d'API**

| Option | Pour | Contre | Décision |
|---|---|---|---|
| Hono | Reprise directe des routes et de la couche réseau du front Kaneo | Couche réseau du front Kaneo non réutilisable de toute façon (voir Fastify) | Écartée |
| **Fastify** | Écosystème mûr (multipart, websocket, rate-limit, swagger), logs pino | Couche réseau du front Kaneo non réutilisable | **Retenue** : le front est refait et on ne pioche que des composants, donc cette couche aurait été réécrite de toute façon |

## 8. Laissé au constructeur

- Découpage précis des packages du monorepo.
- Outil de génération du client d'API (orval, openapi-typescript…).
- Algorithme d'ordre des tâches (positions entières ou fractionnaires).
- Mécanisme de file de jobs pour les e-mails.
- Bibliothèque de composants UI et style visuel.
- Ordre d'implémentation, tant que le cœur (projets → tâches → backlog et sprints → board → droits) arrive en premier.

## 9. Repo

- Nom provisoire : **sprint-planner**.
- Repo : `opensource-contribution/sprint-planner/` (Git local, pas encore de remote).
