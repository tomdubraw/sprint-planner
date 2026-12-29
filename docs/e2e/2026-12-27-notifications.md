# Vérification visuelle : notifications

Date : 2026-12-29. Deux comptes membres (Ann en français, Bob en anglais) et un super-admin, WebKit sans fenêtre, serveurs de dev sur une copie de la base de dev, Mailpit séparé. Délai des récapitulatifs réduit à 1 minute.

Combinaisons couvertes : clair fr-FR à 1365 px, sombre en-US à 390 px (aucun défilement horizontal de la page).

| Étape | Résultat | Capture |
|---|---|---|
| Lien d'une fiche ouvert sans session, puis connexion | Retour sur la fiche demandée | |
| Bob assigne, commente et change le statut ; un sprint démarre puis se termine | 5 non lues, sans recharger la page | `nt-cloche-fr` |
| E-mail récapitulatif | Un seul par personne, dans sa langue, groupé par projet, sans le texte du commentaire | |
| Clic sur « a terminé Sprint 1 » | Récapitulatif du sprint ouvert, notification lue | `nt-recap-fr` |
| Clic sur une notification de tâche | Fiche ouverte, les trois notifications de la tâche lues | |
| Commentaire reçu, fiche ouverte | Affiché et aussitôt lu | `nt-fiche-fr` |
| Accès au projet retiré, panneau ouvert | La notification disparaît de la liste et du compteur | |
| « Tout marquer comme lu » | Compteur vide | |
| Commentaires coupés dans les préférences, page rechargée | Réglage gardé, absents de l'e-mail suivant, présents dans la cloche | `nt-preferences-fr`, `nt-preferences-en-sombre-390` |
| Lien de l'e-mail ouvert sans session, à 390 px | Connexion, puis le récapitulatif demandé | `nt-cloche-en-sombre-390` |
| Serveur d'e-mail arrêté | Un échec compté, nouvel essai prévu une minute après | |
| Serveur relancé | E-mail reçu, compteur d'échecs remis à zéro | |

## Après les correctifs de relecture

Même montage, un super-admin membre de l'espace, clair en-US à 1365 px, envoi d'e-mails coupé.

| Étape | Résultat |
|---|---|
| Clic sur « a terminé Sprint 4 », backlog déjà affiché | Récapitulatif ouvert, notification lue, `sprintId` retiré de l'adresse |
| Récapitulatif replié, même notification cliquée | Rouvert |
| Session supprimée en base, puis clic sur le tableau | Page de connexion aussitôt, puis retour au tableau |
| Session supprimée en base, sans rien faire | Page de connexion en 2 s, puis retour au tableau |
| Déconnexion par le menu | `/login`, sans page de retour |

## Reste connu, non bloquant

- La fiche d'une tâche recouvre la cloche : il faut la fermer pour ouvrir le panneau.
- « Mot de passe oublié » ne garde pas la page demandée.

## Non vérifié

- Lecteur d'écran, navigation au clavier dans le panneau, autre moteur que WebKit.
