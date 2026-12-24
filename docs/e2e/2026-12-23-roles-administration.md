# Vérification visuelle — plan 5 (rôles personnalisés et administration)

Date : 2026-12-23. Navigateur WebKit sans fenêtre piloté par l'agent, sur `pnpm --filter @sp/api dev` (port 3100) et `pnpm --filter @sp/web dev`, base de dev existante (espace « Équipe »). Super-admin de test créé par `bootstrap-superadmin`, personne invitée « Claire Demande » ; comptes, espaces et tâche de test supprimés ensuite. E-mails lus dans Mailpit.

Combinaisons couvertes : clair fr-FR à 1365 px pour tout le parcours ; sombre en-US à 1365 px (utilisateurs, éditeur de rôle, nouveau mot de passe) ; 390 px en clair fr-FR (réglages, éditeur de rôle, utilisateurs) et en sombre en-US (réglages).

La « session ouverte ailleurs » est une seconde connexion par l'API, pas un second navigateur.

## Parcours : OK

| Étape | Résultat | Capture |
|---|---|---|
| Composer « Client demandeur » | Rôle créé avec les seuls droits cochés : tâches dans le backlog, commentaires, « les siennes / les siens » pour modifier et supprimer | `ra-reglages-fr` |
| Inviter et accepter avec ce rôle | Le rôle est proposé dans l'invitation ; compte créé depuis le lien reçu | — |
| Droits du rôle | Création dans le backlog mais pas dans le sprint ; sa tâche est modifiable, celle d'un autre est en lecture seule ; ni « Inviter » ni « Réglages » ; adresses e-mail des membres absentes ; `/settings` : « Introuvable » ; `/admin` : renvoi vers l'espace ; API des rôles et de la console : `403` | — |
| Modifier le rôle | « L'enregistrement change les droits de 1 membre », droit ajouté | `ra-editeur-role-fr` |
| Supprimer le rôle utilisé | Rôle de remplacement exigé ; la personne passe « Lecteur » | `ra-suppression-role-fr` |
| Espace de test | Création depuis la console, renommage, transfert confirmé (l'ancien propriétaire devient administrateur), suppression possible seulement avec le nom exact | `ra-suppression-espace-fr` |
| Désactiver un compte connecté ailleurs | L'autre session répond `401` aussitôt ; badge « Désactivé » dans la console et la liste des membres ; connexion refusée avec « Ce compte est désactivé. » | `ra-desactivation-fr`, `ra-utilisateur-desactive-fr`, `ra-connexion-desactive-fr` |
| Réactiver | Connexion de nouveau possible, même rôle | — |
| Nommer puis retirer un super-admin | API de la console : `200` puis `403`, sans reconnexion ; sur son propre compte, ni désactivation ni retrait dans le menu | `ra-utilisateurs-fr` |
| Mot de passe oublié | Même message pour une adresse connue, inconnue ou désactivée ; aucun e-mail pour le compte désactivé | `ra-mot-de-passe-oublie-fr` |
| Nouveau mot de passe | Saisies différentes refusées ; après changement, l'autre session et l'ancien mot de passe répondent `401` ; lien réutilisé : « Ce lien est invalide ou a expiré. » | `ra-nouveau-mot-de-passe-fr`, `ra-mot-de-passe-change-fr`, `ra-lien-invalide-fr` |
| Langue du profil | Choix enregistré ; l'e-mail de réinitialisation suivant est en anglais, et le parcours complet refait en anglais | `ra-new-password-en-dark` |
| 390 px | Aucun débordement de la page ; le tableau des utilisateurs défile dans son cadre | `ra-reglages-390`, `ra-role-390`, `ra-role-390-bas`, `ra-utilisateurs-390`, `ra-settings-en-dark-390` |
| Sombre, en-US | Textes traduits, contrastes corrects à l'œil | `ra-users-en-dark`, `ra-role-en-dark` |

## Défaut trouvé et corrigé pendant la vérification

| Défaut | Correction |
|---|---|
| Après un transfert de propriété, la liste « Nouveau propriétaire » restait vide, sans « Choisir un membre » | La liste reste contrôlée quand le choix est vidé (même correction préventive pour le rôle de remplacement) ; test, puis transfert rejoué dans le navigateur |

## Restes connus, non bloquants

- Un toast peut recouvrir quelques secondes le dernier bouton de la liste des rôles (position commune à toute l'application).
- À 390 px, les actions d'un utilisateur ne sont visibles qu'après avoir fait défiler le tableau.
- Une seconde demande de réinitialisation dans les 2 minutes n'envoie rien, et la page ne le dit pas (voulu : le message ne révèle rien).
