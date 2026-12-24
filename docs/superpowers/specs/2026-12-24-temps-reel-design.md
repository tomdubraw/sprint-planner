# Temps réel : conception

Spec générale : `2026-12-15-sprint-planner-design.md`, §4.8 et §5. Choix faits par l'agent sur demande de Thomas (« continue tout seul ») ; à valider ou invalider après coup, voir « Points tranchés ».

## Intention

Deux personnes sur le même projet voient le même état sans recharger, et personne n'écrase sans le savoir la description d'un autre.

## Objectifs

- Un changement fait par un autre apparaît en une à deux secondes sur le board, la liste, le backlog et la fiche tâche ouverte.
- Un utilisateur ne reçoit que les signaux des projets qu'il voit. Un accès retiré ferme sa connexion aussitôt.
- La description est protégée par une version. Les autres champs : le dernier qui enregistre gagne.
- Un texte en cours de saisie n'est jamais effacé par une mise à jour distante.

## Hors périmètre

- Édition collaborative, curseurs, présence.
- Pages Membres, Réglages d'espace, Labels, Console : inchangées (relues à l'ouverture et au retour sur l'onglet).
- Plusieurs instances d'API : diffusion en mémoire. Redis attendra ce besoin.

## Approches

| Approche | Pour | Contre |
|---|---|---|
| **Signal sans contenu, relecture par l'API** (retenue) | Aucun contrôle d'accès à réécrire : la relecture passe par les routes existantes. Aucun contenu ne peut fuir. | Une relecture par changement et par personne connectée au projet |
| Données complètes dans l'événement | Pas de relecture | Chaque événement doit être filtré par destinataire (relations, projets masqués) ; deux chemins de données à garder identiques |
| Interrogation périodique (gardée en secours) | Rien côté serveur | Délai, charge constante, pas de coupure immédiate |

## Serveur

- `GET /api/projects/:projectId/live` (WebSocket, `@fastify/websocket`). Mêmes contrôles que les autres routes de projet, avant l'ouverture : 401, 404. En-tête `Origin` présent et différent de l'origine d'`APP_URL` : 403.
- Messages du serveur, en JSON :
  - `{"type":"project"}` : une donnée du projet a pu changer ;
  - `{"type":"task","taskId":"…"}` : seuls les commentaires ou pièces jointes de cette tâche ont changé ;
  - `{"type":"workspace"}` : membres, rôles, labels ou projets de l'espace ont pu changer.
- Les messages du client sont ignorés ; taille maximale 1 Kio.
- L'émission se fait en un seul point, un hook `onSend` (un navigateur fermé juste après l'écriture n'avale pas le signal) : toute écriture réussie (ni GET, ni HEAD, ni OPTIONS, statut < 400) émet selon la route : projet, espace ou administration. Les émissions passent une par une : un signal ne double jamais une vérification d'accès en attente. Renommer, archiver ou supprimer un projet envoie `workspace` à ceux qui le voient. Une route future est donc couverte sans y penser. Les routes d'écriture des commentaires et pièces jointes portent `config: { live: "task" }`.
- **Autres projets touchés** : une relation peut relier deux projets (indicateur « bloquée »). Un signal `project` part aussi vers les projets reliés, avant ou après l'écriture, mais seulement aux personnes qui voient aussi le projet modifié. Un changement de projet d'une tâche prévient l'origine et la destination.
- **Coupure** : après une écriture d'espace, d'administration ou sur le projet lui-même, l'accès de chaque connexion concernée est relu ; sans accès, elle est fermée avec le code `4404`, avant tout signal. Toutes les 30 s, chaque connexion est sondée (sans réponse au tour suivant : coupée) et sa session relue sans la prolonger ; session finie ou compte désactivé : code `4401`. Entre l'enregistrement d'un retrait et sa vérification, un signal sans contenu peut encore partir.

## Interface

- Une connexion par page de projet, ouverte par `ProjectLayout`.
- Un signal invalide les requêtes affichées, au plus une fois toutes les 500 ms. Rien n'est relu pendant un glisser-déposer, pendant une écriture en cours, ni dans un onglet caché (une relecture prolonge la session) : la relecture attend la fin.
- Connexion perdue : nouvel essai après 1 s, puis le double jusqu'à 30 s, avec une part aléatoire. Au retour, tout est relu. Codes `4401` et `4404` : pas de nouvel essai, relecture immédiate de la page et de la session, qui mène à l'écran existant.
- Une relecture ratée ne remplace jamais un écran déjà affiché par une erreur.
- Le WebSocket n'est pas indispensable : sans connexion depuis 10 s (proxy qui le bloque, coupure), la page est relue toutes les 15 s, avec les mêmes pauses qu'un signal, jusqu'à la reconnexion. Un retrait d'accès y est alors vu en 15 s au plus dans un onglet visible.
- Un avertissement discret n'apparaît que si ces relectures échouent aussi (serveur injoignable, navigateur hors ligne).

## Description et titre

- `task.description_version` (entier, 1 au départ) augmente quand la description change réellement. Elle figure dans la tâche renvoyée par l'API.
- `PATCH /api/tasks/:taskId` : `descriptionVersion` est obligatoire avec `description` (sinon 400). Version dépassée : 409 `CONFLICT`, « Description was modified », rien n'est enregistré, même les autres champs de la requête. Texte identique à celui en base : accepté.
- Champ non modifié par l'utilisateur : il suit la valeur distante, et le quitter n'écrit rien.
- Description modifiée des deux côtés : un encart apparaît, avant même l'enregistrement si le signal arrive pendant la saisie. Il montre la version récente en lecture seule ; l'éditeur garde le texte saisi. Deux actions : « Enregistrer mon texte » (remplace la version affichée) et « Prendre la version récente » (abandonne le texte saisi). Tant que l'encart est ouvert, quitter le champ n'enregistre rien.
- Fermer la fiche avec un conflit non réglé, ou pendant un enregistrement qui échoue, garde le texte en mémoire : une notification le dit, et rouvrir la tâche restaure le texte et l'encart. Il est perdu au rechargement de la page. Il est lié au compte : une autre personne connectée dans le même onglet ne le voit pas.
- Titre : le texte en cours de saisie est conservé et le dernier enregistrement gagne.

## Points tranchés

| # | Choix | Alternative écartée | Coût d'un changement d'avis |
|---|---|---|---|
| 1 | Signal sans contenu, puis relecture | Données dans l'événement | Élevé |
| 2 | Hook unique pour toutes les écritures | Émission dans chaque service | Moyen |
| 3 | Temps réel sur les pages de projet seulement | Aussi Membres, Réglages, Console | Moyen (une connexion par espace) |
| 4 | L'auteur du changement reçoit aussi son signal : une relecture de plus | Identifier l'émetteur | Faible |
| 5 | Numéro de version obligatoire avec la description | Facultatif : un client pourrait écraser sans le savoir | Faible |
| 6 | Encart avec deux actions, fusion à la main | Comparaison ligne à ligne | Moyen |
| 7 | Texte en conflit gardé en mémoire | Gardé dans le navigateur | Faible |
| 8 | Sans WebSocket : relecture toutes les 15 s, avertissement seulement si le serveur ne répond pas (décision de Thomas) | Server-Sent Events ; avertissement dès la perte du WebSocket | Faible |
| 9 | Session revérifiée toutes les 30 s : une déconnexion ou une réinitialisation de mot de passe peut mettre 30 s à couper le flux. Un retrait d'accès est immédiat. | Coupure immédiate partout | Faible |
