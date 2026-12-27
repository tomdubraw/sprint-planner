# Recherche, filtres et notifications : conception

Spec générale : `2026-12-15-sprint-planner-design.md`, §4.6 et §4.7. Points ouverts tranchés le 26/12 après deux challenges (Fable 5.2, GPT-6.3 Astra), à la demande de Thomas.

## Intention

Retrouver une tâche en quelques lettres, voir ce qui m'attend tous projets confondus, et être prévenu de ce qui me concerne sans devoir surveiller les projets ni recevoir une pluie d'e-mails.

## Découpage

Deux lots livrables séparément, chacun fusionné dans `main` quand il est vérifié :

- **Lot A** : recherche, « Mes tâches », filtres et filtres sauvegardés.
- **Lot B** : notifications dans l'interface, préférences, e-mails groupés.

## Hors périmètre

- Recherche dans les commentaires, les champs personnalisés et les pièces jointes.
- Mentions `@nom`, abonnement à une tâche, notifications du navigateur ou mobiles.
- Filtres partagés entre membres, filtre dans l'adresse de la page.
- Notifications en direct hors des pages de projet : la cloche s'y met à jour en une minute.

## Lot A

### Recherche

- La palette `⌘K` cherche dans **tous les projets visibles de l'espace courant**, sur la clé, le titre et la description. Aujourd'hui elle ne connaît que les tâches du projet affiché.
- Chaque mot saisi doit apparaître, dans n'importe quel ordre, sans tenir compte de la casse ni des accents, même au milieu d'un mot : « fact » trouve « Préfacturation ». Les adresses des liens et images du Markdown ne comptent pas.
- Ordre : clé exacte, puis début de clé (« WEB-1 » trouve aussi `WEB-12`), puis mots tous dans le titre, puis dans la description ; à égalité, la tâche modifiée le plus récemment. 20 résultats au plus, avec la clé, le titre, le projet et l'état terminé.
- **Mots ressemblants**, dans les titres et les descriptions : un mot d'au moins 4 lettres est aussi remplacé par les mots proches déjà employés dans les tâches (ressemblance ≥ 0,5 entre mots entiers) : « factures » trouve « facture », « conexion » trouve « connexion ». Ces résultats viennent toujours après les correspondances exactes, la tâche modifiée le plus récemment d'abord (les classer par ressemblance prendrait plusieurs secondes sur 100 000 tâches). Limites : deux lettres inversées ne passent pas (« factrue »), et la correction joue sur un mot à peu près complet, pas sur ses premières lettres.
- Les mots employés sont tenus dans un **lexique** en base. Il ne sert qu'à élargir la recherche et n'est jamais affiché. Un mot employé seulement dans des projets que je ne vois pas ne change rien à mes résultats : le mot proche doit figurer en entier dans une tâche visible, et le nombre de mots proches n'est pas plafonné. Un mot y reste après la suppression de sa dernière tâche.
- Un nombre seul trouve aussi la tâche qui porte ce numéro : « 12 » trouve `WEB-12`.
- Un mot composé est comparé partie par partie : « e-mails » trouve « e-mail ». Un mot contenant `%`, `_` ou `\` est cherché tel quel, sans mots ressemblants.
- Sans texte, la palette ne liste que les projets et les actions : la date de modification change aussi quand un sprint est reporté, une liste de « tâches récentes » serait trompeuse.
- Sur une page sans espace (« Mes tâches », préférences, console), elle cherche dans le dernier espace visité, dont elle affiche le nom.
- Projets archivés exclus, comme dans la barre latérale.
- Choisir un résultat ouvre la fiche dans le backlog de son projet.
- La recherche existante du sélecteur de relations ne change pas.

| Approche | Pour | Contre |
|---|---|---|
| **Morceaux de mots et mots ressemblants, index trigrammes** (`pg_trgm`, `unaccent`) (retenue) | Trouve pendant la frappe et au milieu d'un mot ; pluriels et fautes courantes ; une seule règle en français et en anglais | Un lexique à tenir à jour ; pas de conjugaisons ni de lettres inversées |
| Comparaison directe avec tout le texte (`word_similarity`) | Pas de lexique | Trop lent : 0,4 à 0,8 s sur 10 000 tâches, 1,5 à 6 s sur 100 000, même avec un seuil de 0,65 |
| Plein texte PostgreSQL (`tsvector`) | Pluriels et conjugaisons | Il faut choisir une langue par tâche ; ne trouve pas un morceau de mot |
| Moteur séparé (Meilisearch…) | Tolère les fautes | Un service de plus à héberger et à garder synchronisé, avec ses propres contrôles d'accès |

Mesuré sur PostgreSQL 17, 100 000 tâches d'environ 1 Ko : 4 ms pour un mot, 0,5 s dans le pire cas mesuré avec deux lettres introuvables. Les deux extensions sont « de confiance » : la migration les installe si le compte de la base a le droit `CREATE` sur elle.

### Mes tâches

- Page `/my-tasks`, lien dans la barre latérale au-dessus des projets, présent dans tous les espaces.
- Les tâches **non terminées** qui me sont assignées, dans tous les espaces et projets que je vois, hors projets archivés. Règle « terminée » habituelle : colonne terminée et sous-tâches terminées. Une case « Afficher les terminées », décochée par défaut, ajoute à la fin les 100 dernières.
- Tri : échéance la plus proche d'abord, sans échéance à la fin, puis priorité, puis dernière modification. Colonnes : clé, titre, projet (et espace si j'en ai plusieurs), statut, priorité, échéance (une échéance dépassée est signalée par un texte, pas par la seule couleur).
- Un clic ouvre la fiche dans le backlog de son projet.
- La page se relit toutes les 60 s quand elle est affichée : les signaux temps réel n'atteignent que les pages de projet.

### Filtres

- Un bouton « Filtrer » ajoute une condition ; chaque condition est une puce au-dessus des tâches, modifiable et retirable. La recherche par texte et les avatars d'assignés actuels restent, et les avatars pilotent la même condition « Assigné ».
- Champs : statut, assigné, priorité, label, sprint, date de début, échéance, et chaque champ personnalisé du projet. Opérateurs « est » et « n'est pas ».
- Une condition accepte plusieurs valeurs : **ou** entre les valeurs d'une condition, **et** entre les conditions. « N'est pas » : aucune des valeurs. « Aucun » est une valeur proposée (sans assigné, sans date, champ vide).
- Dates : en retard, aujourd'hui, 7 prochains jours, aucune, ou une période. « En retard » suit la seule date, pas l'état de la tâche. Texte : contient. Nombre : égal. Choix multiple et labels : au moins une des valeurs.
- Le filtre porte sur ce que chaque vue affiche déjà : le sprint actif sur le board, les tâches parentes dans le backlog.
- Le filtre s'applique au backlog, au board et à la liste, et reste actif en passant de l'un à l'autre. Il s'efface en changeant de projet ou en rechargeant la page.
- Le filtrage se fait dans le navigateur, comme aujourd'hui : les trois vues ont déjà toutes leurs tâches.
- **Filtres sauvegardés**, par utilisateur et par projet : enregistrer sous un nom, appliquer, supprimer. Réutiliser un nom remplace le filtre, après l'avoir annoncé. 50 au plus par projet. Une valeur supprimée depuis (label, membre, champ) reste une puce « valeur supprimée », à retirer.

## Lot B

### Événements

| Événement | Destinataires |
|---|---|
| On m'assigne une tâche (création comprise) | Le nouvel assigné |
| Commentaire ajouté | Auteur de la tâche, assigné, personnes ayant commenté |
| Changement de statut | Auteur de la tâche et assigné |
| Sprint démarré ou clôturé | Membres de l'espace qui ont accès au projet |

- Jamais pour sa propre action, ni pour un compte désactivé, ni pour quelqu'un qui n'a pas accès au projet, ni pour un super-admin qui n'est pas membre de l'espace.
- Une seule notification par personne et par événement, même à plusieurs titres.
- Pas de notification quand un réglage de colonnes déplace des tâches, quand une clôture de sprint les reporte, ni quand un commentaire est modifié.
- Un super-admin extérieur à l'espace peut donc chercher partout, mais n'est jamais notifié.
- La notification est écrite dans la même transaction que l'action : ni perdue, ni envoyée pour une action annulée. Supprimer la tâche, le commentaire ou le projet supprime ses notifications.
- **Accès revérifié à la lecture et à l'envoi** : une notification d'un projet que je ne vois plus n'apparaît pas, ne compte pas et ne part pas par e-mail. Pour une tâche déplacée, il faut voir le projet d'origine et le projet actuel (le nom des statuts vient de l'ancien).
- L'auteur d'une action suit la règle de l'annuaire : « un membre » ou « un administrateur » s'il est extérieur à l'espace.

### Interface

- Cloche dans la barre du haut, avec le nombre de non-lues (« 99+ » au-delà). Elle couvre tous les espaces.
- Panneau : 30 notifications, les plus récentes d'abord, puis « Voir plus ». Chacune : qui, quoi, clé et titre actuels de la tâche, espace, date relative, état non lu. « Tout marquer comme lu » s'arrête à la plus récente affichée : une notification arrivée entre-temps reste non lue.
- Un clic marque comme lue et ouvre la tâche, le board pour un sprint démarré, ou le récapitulatif du sprint dans le backlog pour un sprint clôturé.
- Voir une tâche dans sa fiche marque aussi ses notifications comme lues, y compris celles qui arrivent pendant que la fiche est ouverte et l'onglet visible : sinon un e-mail annoncerait ce qui vient d'être vu. Un commentaire n'est marqué lu que s'il est affiché.
- Mise à jour : aussitôt sur la page du projet concerné (signal existant), sinon toutes les 60 s et au retour sur l'onglet. Cette relecture ne prolonge pas la session.
- Les notifications de plus de 90 jours sont supprimées.

### E-mails

- **Un seul e-mail récapitulatif** par personne : il part quand la plus ancienne notification en attente a N minutes, et contient tout ce qui attend. N = 15 par défaut, entre 1 et 720. Le délai entre deux e-mails à la même personne n'est jamais inférieur à N.
- Une notification lue avant l'envoi n'est pas envoyée. Au-delà de 24 h sans envoi possible (panne SMTP), elle reste dans l'interface seulement : pas d'avalanche au retour du serveur.
- Réglages d'instance, par variables d'environnement comme les autres :
  - `NOTIFICATION_DIGEST_MINUTES` (15) ;
  - `NOTIFICATION_MAX_PER_HOUR` (4) : plafond par personne, demandé par la spec générale ; il n'a d'effet que si N est inférieur à 15 ;
  - `NOTIFICATION_MAIL_PER_MINUTE` (30) : débit total des récapitulatifs. Invitations et réinitialisations, déclenchées à la main, ne sont ni comptées ni ralenties.
- Contenu : dans la langue du compte, groupé par projet ; qui, quoi, clé et titre avec un lien ; **pas le texte des commentaires**. 50 lignes au plus, puis « et N autres ». L'objet ne cite aucun nom de tâche. Un lien mène aux préférences. Ouvert sans être connecté, un lien mène à sa page après la connexion.
- Échec : nouvel essai après 1, 2, 4… minutes, 60 au plus ; les autres destinataires ne sont pas bloqués. Un envoi dure 60 s au plus, puis sa connexion est coupée. Un arrêt ou une coupure entre l'acceptation par le serveur SMTP et son enregistrement peut provoquer un doublon ; hors limite de 24 h, rien n'est perdu.
- La file est en base : l'API la vide toutes les 30 s, aucun service de plus. Pendant un déploiement, une seule des deux instances envoie à la fois. Seule exception : si sa connexion à la base tombe pendant un envoi, l'autre peut prendre le relais avant la fin de cet envoi, d'où un doublon possible.

### Préférences

Page `/settings/notifications`, depuis le menu du compte, le panneau et l'e-mail : couper tous les e-mails, choisir les événements, choisir les espaces dont je suis réellement membre. Tout est actif par défaut, y compris les espaces rejoints plus tard. Elles ne règlent **que l'e-mail** : la cloche montre toujours tout.

## Choix retenus

| # | Choix proposé | Alternative | Coût d'un changement d'avis |
|---|---|---|---|
| 1 | Recherche par morceaux de mots, puis mots ressemblants, dans les titres et les descriptions | Plein texte avec pluriels | Moyen |
| 2 | La palette cherche dans l'espace courant | Dans tous mes espaces | Faible |
| 3 | Un sprint démarré ou clôturé prévient tous les membres qui ont accès au projet, clients compris | Seulement ceux qui ont une tâche dans le sprint | Faible |
| 4 | L'e-mail ne cite pas le texte des commentaires | Citer un extrait | Faible |
| 5 | Les préférences ne règlent que l'e-mail | Couper aussi des événements dans la cloche | Faible |
| 6 | Réglages d'envoi par variables d'environnement | Écran dans la console | Moyen |
| 7 | Filtre gardé en mémoire, pas dans l'adresse | Lien partageable | Moyen |
| 8 | Cloche à jour en 60 s hors des pages de projet | Connexion temps réel par utilisateur | Moyen |
| 9 | « Mes tâches » montre les tâches non terminées, et les terminées sur demande (retenu au second challenge) | Seulement les non terminées | Faible |
