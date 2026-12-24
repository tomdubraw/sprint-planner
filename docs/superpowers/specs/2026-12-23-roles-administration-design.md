# Rôles personnalisés et administration - design

Date : 2026-12-23. Plan 5 dans l'ordre d'écriture (« Rôles personnalisés et administration », n° 4 de `2026-12-15-00-roadmap.md`). Complète la spec générale (`2026-12-15-sprint-planner-design.md`, §3, §4.1, §4.5, §4.10 et §4.11).

Les éléments marqués **[choix]** sont des décisions prises par l'agent pendant la conception, que Thomas n'a pas tranchées explicitement ; il peut les remettre en cause à la lecture.

## Intention

Ouvrir un espace à un client avec exactement les droits voulus. Le cas de référence est le « Client demandeur » de la spec générale : il crée dans le backlog, commente, modifie et supprime ses propres tâches et commentaires, et rien d'autre.

Donner aussi au super-admin de quoi tenir l'instance sans passer par la base ou la ligne de commande : voir tous les espaces et tous les comptes, désactiver un compte, aider quelqu'un qui a perdu son mot de passe.

## Objectifs

- Créer, modifier et supprimer des rôles dans un espace, permission par permission, avec la portée « les siennes » ou « toutes » là où elle existe.
- Empêcher toute élévation de droits par les rôles, les membres ou les invitations.
- Une page de réglages de l'espace : nom, transfert de propriété, suppression, rôles.
- Une console super-admin : espaces et utilisateurs.
- Réinitialiser un mot de passe par e-mail, à la demande de l'utilisateur ou du super-admin.
- Enregistrer la langue dans le profil, et écrire les e-mails dans cette langue.

## Non-objectifs

- Réglages d'instance dans l'interface (SMTP, stockage, envoi groupé, SSO) : ils restent des variables d'environnement ; ceux des e-mails groupés et du SSO viendront avec leurs plans.
- Supprimer un compte : ses tâches, commentaires et historique y font référence ; on le désactive.
- Modifier le nom ou l'e-mail d'un compte, changer son mot de passe depuis un profil, liste des appareils connectés (plan SSO et sessions).
- Rôles partagés entre espaces, droits différents d'un projet à l'autre pour un même membre, journal d'audit de l'administration.
- Se connecter à la place d'un utilisateur.
- Mise à jour en direct des droits dans un onglet déjà ouvert (plan « Temps réel ») : l'API applique les nouveaux droits dès la requête suivante, l'interface au rechargement des données.

## Anti-objectifs

- Une personne qui obtient, pour elle ou pour un complice, un droit qu'elle n'avait pas.
- Une instance sans aucun super-admin actif, ou un espace sans propriétaire.
- Un écran de droits à la Jira : une seule page, un rôle, une liste de droits lisibles.
- Révéler l'existence d'un compte depuis la page de connexion.

## Approches considérées

**Élévation de droits**

1. **Plafond : on n'accorde que ce qu'on a** - **retenue (Thomas)**. « Gérer les rôles » et « modifier les membres » se délèguent sans donner les pleins pouvoirs.
2. Tout sauf propriétaire - écartée : chacun de ces deux droits équivaudrait à administrateur.

**Désactivation d'un compte**

1. **Champ `disabled_at` sur le compte, contrôlé par notre code** - **retenue [choix]**. Une colonne et deux points de contrôle.
2. Plugin `admin` de better-auth - écartée : il apporte son propre modèle de rôles d'instance, des routes et l'usurpation de session, en double de `is_super_admin`.

## Rôles

### Qui peut faire quoi

- **Rôles intégrés** : Propriétaire est fixe. Les droits d'Administrateur, Éditeur et Lecteur sont modifiables dans chaque espace. Ces quatre rôles ne peuvent être ni renommés ni supprimés **[choix]** : leur nom est traduit par l'interface, et le transfert de propriété a besoin du rôle Administrateur.
- **Rôles personnalisés** : un nom (1 à 50 caractères, unique dans l'espace sans tenir compte de la casse, y compris face aux rôles intégrés) et des droits. Le nom est du texte libre, non traduit.
- Gérer les rôles demande `role.manage` **et** l'accès à tous les projets : un rôle vaut pour tout l'espace, un membre limité agirait au-delà de son périmètre. Un membre limité qui a `role.manage` voit les rôles en lecture seule.
- `workspace.delete` n'est accordable à aucun rôle : la suppression de l'espace est réservée au propriétaire (spec générale §4.1).

### Plafond

Un ensemble de droits A **couvre** un ensemble B si chaque droit de B est dans A avec une portée au moins égale (« toutes » couvre « les siennes »). L'acteur est jugé sur ses droits effectifs ; un super-admin a ceux du propriétaire.

| Action | L'acteur doit couvrir |
|---|---|
| Créer un rôle | les droits du nouveau rôle |
| Modifier un rôle | ses droits actuels **et** ses nouveaux droits |
| Supprimer un rôle | ses droits **et** ceux du rôle de remplacement |
| Changer le rôle d'un membre | les droits de son rôle actuel **et** du nouveau |
| Changer l'accès aux projets d'un membre, le retirer | les droits de son rôle actuel |
| Inviter | les droits du rôle proposé |
| Renvoyer ou annuler une invitation | les droits de son rôle **[choix]** |

- Sinon : 403. Les règles existantes sur le périmètre de projets s'ajoutent à celles-ci. `resendInvitation` ne vérifie aujourd'hui aucun périmètre : il applique désormais les mêmes contrôles que l'annulation, car renvoyer prolonge l'invitation.
- On ne modifie ni ne supprime le rôle qu'on porte soi-même **[choix]**, comme on ne modifie pas sa propre appartenance (400). Le propriétaire et les super-admins peuvent modifier tous les rôles sauf Propriétaire.
- Un administrateur couvre un autre administrateur : ils se gèrent entre eux, comme aujourd'hui.

### Supprimer un rôle

- Une invitation est **en attente** tant qu'elle n'est ni acceptée ni annulée, **même expirée** : elle reste dans la liste et la renvoyer la prolonge. Elle compte donc comme une utilisation du rôle.
- Rôle inutilisé (aucun membre, aucune invitation en attente) : simple confirmation.
- Rôle utilisé : la fenêtre indique combien de membres et d'invitations en attente sont concernés et demande un **rôle de remplacement [choix]**, comme pour les colonnes. Propriétaire n'est pas proposé. Sans remplacement, l'API répond 409.
- Les invitations acceptées ou annulées référencent aussi leur rôle en base : elles passent au rôle de remplacement, ou à Lecteur s'il n'y en a pas. Elles n'accordent plus rien, et ne comptent pas comme une utilisation.
- Tout se fait dans une seule transaction.

### Concurrence

Le contrôle et l'écriture portent sur le même état : droits de l'acteur, rôle visé et rôle du membre sont relus sous verrou, dans la transaction qui écrit. Aucun entrelacement ne doit permettre :

- d'attribuer un rôle au moment où il est renforcé au-delà du plafond de l'acteur ;
- à un acteur dont les droits viennent d'être retirés de terminer une modification ;
- une erreur 500 ou une invitation perdue quand on accepte une invitation dont le rôle est en cours de suppression : la personne entre avec le rôle de remplacement ;
- de laisser un espace sans propriétaire, ou avec deux : le transfert de propriété prend le même verrou que les modifications de membres et d'invitations, y relit l'acteur et le destinataire, et échoue sans rien changer si le destinataire vient d'être retiré ou désactivé, ou si l'acteur n'est plus propriétaire.

### API

| Route | Droit | Effet |
|---|---|---|
| `GET /api/workspaces/{id}/roles` | `role.manage`, `member.invite` ou `member.update` | Rôles : clé, nom, intégré ou non, droits, nombre de membres et d'invitations en attente, `canAssign`, `canEdit` pour l'appelant |
| `POST /api/workspaces/{id}/roles` | `role.manage` | Crée (nom, droits) |
| `PATCH /api/workspaces/{id}/roles/{key}` | `role.manage` | Renomme (rôle personnalisé) ou change les droits |
| `DELETE /api/workspaces/{id}/roles/{key}` | `role.manage` | Supprime, avec `replacementKey` éventuel |

- Nom déjà pris : 409. Droits invalides, portée « les siennes » sur un droit qui n'en a pas, `workspace.delete` : 400. Rôle d'un autre espace : 404.
- `canAssign` et `canEdit` sont calculés par l'API : l'interface ne réécrit pas la règle du plafond.
- `GET /api/workspaces/{id}/members` porte `roleCovered` pour chaque membre (l'appelant détient tous les droits de son rôle) : qui peut seulement retirer des membres n'a pas accès à la liste des rôles.
- Les réponses qui portent un `roleKey` affiché (membres, invitations, espaces) gagnent un `roleName`, pour nommer un rôle personnalisé à quelqu'un qui ne peut pas lister les rôles.

### Interface

Page **Réglages de l'espace** (`/w/{id}/settings`), dans la barre latérale, visible avec `workspace.update`, `role.manage` ou la propriété de l'espace. Aujourd'hui, aucun écran ne permet de renommer, transférer ou supprimer un espace alors que l'API le fait ; la page les ajoute **[choix]**.

- **Général** : nom ; transfert de propriété à un membre actif, avec confirmation qui rappelle que l'ancien propriétaire devient administrateur ; suppression, confirmée en tapant le nom de l'espace.
- **Rôles** : liste des rôles (nom, « Intégré », nombre de membres) et bouton « Nouveau rôle ». Un rôle s'ouvre dans un éditeur :
  - nom ; à la création, « Partir de » préremplit les droits d'un rôle existant (Lecteur par défaut) **[choix]** ;
  - droits groupés par ressource (Espace, Membres, Projets, Sprints, Tâches, Commentaires, Labels), chacun avec un libellé clair, pas sa clé technique ;
  - une case par droit ; pour les cinq droits à portée, un choix « Non / Les siennes / Toutes » ;
  - un droit que l'acteur n'a pas est désactivé, avec l'explication « Vous n'avez pas ce droit » ;
  - une aide là où l'effet surprend : « modifier les membres » donne accès aux adresses e-mail ; « supprimer un projet » supprime ses tâches ; « modifier une tâche » permet d'y joindre des fichiers ;
  - rappel permanent : tout membre voit le contenu des projets auxquels il a accès, sans droit particulier ;
  - enregistrement explicite, qui rappelle le nombre de membres touchés quand le rôle est utilisé.
- Les listes de choix de rôle (membres, invitations) montrent les rôles que l'appelant peut attribuer, personnalisés compris.
- Portée « les siennes » : toute action de tâche ou de commentaire dans l'interface suit l'auteur de l'élément. Un écran qui l'ignore est corrigé dans ce plan.

## Console super-admin

`/admin`, lien dans le menu utilisateur des seuls super-admins. Les routes `/api/admin/*` répondent 403 aux autres, comme la création d'espace aujourd'hui ; l'interface renvoie un non super-admin à l'accueil.

### Espaces

- Tableau : nom, propriétaire (nom et e-mail, ou « Invitation en attente » avec l'adresse), nombre de membres, nombre de projets, date de création ; recherche par nom.
- Actions : ouvrir, créer (fenêtre existante), aller aux réglages de l'espace (renommer, transférer, supprimer). Pas de doublon de ces actions dans la console.
- Un espace dont le propriétaire est désactivé est signalé, avec un lien vers le transfert.

### Utilisateurs

- Tableau : nom, e-mail, super-admin, état (actif, désactivé), espaces avec leur rôle, date de création ; recherche par nom ou e-mail. Liste complète en une réponse, filtrée dans la page : l'instance vise moins de 200 comptes.
- Actions, chacune avec confirmation : désactiver ou réactiver, envoyer un lien de réinitialisation, nommer ou retirer un super-admin.
- **Sur soi-même** : ni désactivation, ni retrait du rôle de super-admin (400).
- **Toujours un super-admin actif** : deux super-admins qui se retirent ou se désactivent l'un l'autre au même moment n'aboutissent pas tous les deux. Les super-admins sont verrouillés dans un ordre fixe, et l'acteur est revérifié sous le verrou.
- Un compte désactivé ne peut pas être nommé super-admin (409).

### Compte désactivé

- Toutes ses sessions sont supprimées dans la même transaction ; plus aucune requête ne passe, même avec un cookie encore valide. Aucune nouvelle session ne peut être ouverte, quel que soit le chemin (mot de passe, réinitialisation, invitation, et plus tard SSO).
- Connexion avec le bon mot de passe : « Ce compte est désactivé ». Avec un mauvais mot de passe : le message habituel, pour ne rien révéler.
- **Ses tâches lui restent assignées (Thomas)**. Son nom reste visible, avec la mention « désactivé » dans la liste des membres et partout où l'assigné est affiché en clair.
- On ne peut plus lui assigner de tâche (400), mais modifier ou déplacer une tâche qui lui est déjà assignée ne la désassigne pas.
- Il garde ses appartenances et ses rôles ; on peut toujours le retirer d'un espace. La réactivation remet tout en l'état ; il doit se reconnecter.
- On ne transfère pas un espace à un compte désactivé, et on ne le désigne pas propriétaire à la création d'un espace (400) **[choix]**.
- S'il est propriétaire d'espaces, la confirmation les liste ; la désactivation reste possible, un super-admin pouvant transférer la propriété **[choix]**.

## Réinitialiser un mot de passe

- **« Mot de passe oublié ? »** sur la page de connexion (Thomas) : on saisit son e-mail, la réponse est toujours la même (« Si un compte existe pour cette adresse, un lien vient d'être envoyé »). L'envoi se fait hors de la requête : ni une panne SMTP ni le temps de réponse ne révèlent qu'un compte existe.
- **Depuis la console** (Thomas) : même e-mail, même lien. Le super-admin ne voit jamais le lien. Une panne SMTP lui est signalée.
- Le lien ouvre `/reset-password/{token}` : nouveau mot de passe (8 caractères au moins), puis retour à la connexion. Il vaut une heure et une seule fois **[choix]** ; expiré ou déjà utilisé, la page le dit et propose d'en redemander un.
- Changer le mot de passe ferme toutes les sessions du compte **[choix]**.
- Compte désactivé : aucun e-mail depuis la page de connexion (même réponse), action indisponible dans la console. Un lien émis avant la désactivation ne réactive rien.
- Pas plus d'un e-mail toutes les deux minutes par compte depuis la page de connexion **[choix]**, pour ne pas inonder une boîte. La limite par adresse IP de better-auth s'applique en plus en production.
- Le jeton est stocké haché, comme celui des invitations.

## Langue du profil

- `user.locale` : `fr-FR`, `en-US` ou vide. Le menu de langue existant enregistre le choix dans le profil quand on est connecté (`PATCH /api/me`), et dans le navigateur dans tous les cas.
- À la connexion, la langue du profil l'emporte sur celle du navigateur. Profil vide : celle du navigateur, comme aujourd'hui.
- À l'acceptation d'une invitation, le nouveau compte prend la langue affichée à ce moment **[choix]**.
- **E-mails** (invitation, réinitialisation) en français et en anglais : langue du destinataire s'il a un compte et une langue ; sinon, pour une invitation, celle de la personne qui invite ; sinon le français **[choix]**.
- Le thème clair ou sombre reste propre au navigateur.

## Données

- `user` : `disabled_at` (date, vide = actif), `locale` (texte, vide = non choisi). Aucune des deux n'est modifiable par les routes de better-auth.
- `role` : index unique `(workspace_id, lower(name))`, comme pour les labels. Aucune donnée à migrer : seuls les rôles intégrés existent hors des tests.

## Laissé au constructeur

- Mécanisme exact des verrous (ligne de l'espace, du rôle), pourvu que les propriétés de « Concurrence » soient tenues.
- Bibliothèque ou simples fonctions pour les modèles d'e-mail (deux e-mails, deux langues : des fonctions suffisent).
- Découpage en tâches du plan, ordre d'implémentation.

## Vérification attendue

- **Droits** : chaque ligne du tableau du plafond, en accord et en refus, y compris « les siennes » face à « toutes ». Scénario complet : un rôle qui n'a que `member.update` et `member.invite` ne peut nommer, inviter ni retirer un administrateur.
- **Membre limité** avec `role.manage` : lecture possible, écriture refusée.
- **Concurrence**, entrelacement forcé : attribution pendant un renforcement du rôle ; suppression du rôle pendant une attribution ou une acceptation d'invitation ; retrait du destinataire pendant un transfert de propriété ; deux transferts simultanés ; retraits croisés de deux super-admins.
- **Suppression d'un rôle** référencé par des membres, une invitation en attente et une invitation acceptée. Une invitation expirée suffit à exiger un remplacement (409 sans lui) ; renvoyée puis acceptée, elle donne le rôle de remplacement, pas Lecteur.
- **Compte désactivé** : session existante coupée, connexion refusée, invitation non acceptable, assignation refusée, tâche déjà assignée modifiable et déplaçable sans perdre son assigné, réactivation.
- **Réinitialisation** : réponse identique pour compte connu, inconnu et désactivé, y compris SMTP en panne ; lien à usage unique, expiré ; sessions fermées ; délai de deux minutes.
- **Langue** : profil prioritaire à la connexion, e-mails dans la langue attendue.
- **Navigateur** : composer « Client demandeur », inviter un compte avec ce rôle, vérifier ce qu'il voit et ce qu'il ne peut pas faire ; console ; mot de passe oublié jusqu'à la reconnexion ; clair et sombre, français et anglais, 1365 px et 390 px.
