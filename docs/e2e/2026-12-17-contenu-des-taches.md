# Vérification visuelle — plan 3 (contenu des tâches)

Date : 2026-12-17. Navigateur WebKit piloté par l'agent, sur `docker compose up -d`, `pnpm --filter @sp/api dev` et `pnpm --filter @sp/web dev`, base de dev existante (espace « Équipe », projets « Site web » (WEB) et « Interne » (INT)). Connexion en super-admin (`admin@sp.test`) ; un membre limité au projet WEB, rôle éditeur, est invité pendant le parcours (e-mail lu dans Mailpit) et se connecte dans un second onglet. Glisser-déposer à la souris par des événements pointeur progressifs depuis la poignée de la carte.

Combinaisons couvertes : sombre en-US à 1365 px pour le parcours, clair fr-FR à 1365 px et 390 px pour la reprise.

## Parcours : OK

| Étape | Résultat | Capture |
|---|---|---|
| Sous-tâches | WEB-10 et WEB-11 créées sous WEB-5, une terminée ; parente passée à « Terminé » avec le toast « 1 open subtask » ; carte `1/2`, sous-tâches marquées `↳ WEB-5` | `contenu-01`, `contenu-02` |
| Clôture avec parente « terminée » | La fenêtre liste « WEB-5: done, but 1 open subtask » et la compte parmi les non terminées ; WEB-5 et ses sous-tâches passent au Sprint 5 | `contenu-03` |
| Instantané du sprint clos | WEB-5 apparaît « Terminé » sans la marque « Done », WEB-10 avec | `contenu-04` |
| Labels | Cinq labels créés depuis le panneau (« Create … ») ; pastilles tronquées et `+N` sur la carte et la ligne du backlog | `contenu-05`, `contenu-06` |
| Supprimer un label | Depuis la page « Labels », confirmation nommée (« Delete “SEO”? ») ; le label disparaît du panneau, l'historique garde « added the label SEO » | `contenu-11`, `contenu-19` |
| Relations | WEB-8 bloque WEB-9 ; WEB-9 porte l'indicateur « Blocked by an unfinished task » ; WEB-8 glissée dans « Terminé » l'efface | `contenu-07` à `contenu-09` |
| Relation inter-projets | WEB-8 « Related to » INT-1 ; un clic ouvre INT-1 dans son projet | `contenu-07` |
| Membre limité | Ne voit que WEB ; dans WEB-8, la relation vers INT-1 est absente du détail comme de l'historique | `contenu-10` |
| Champs | « Estimation » (nombre) et « Équipe » (liste Front, Back, Ops) ; « 3,5 » saisi et enregistré 3.5 ; chips sur la carte | `contenu-12` à `contenu-14` |
| Retirer une option utilisée | Confirmation, puis la carte perd « Équipe: Front » et garde l'estimation | `contenu-15` |
| Description | Gras, liste, cases à cocher, lien (`https://example.com/maquette`, nouvel onglet) ; relu après rechargement | `contenu-16` |
| Commentaires | Commentaire publié, modifié (mention « edited »), supprimé | `contenu-17` |
| HTML collé | `<img src=x onerror=alert(1)>` collé dans un commentaire s'affiche en texte ; aucun `<img>` dans le DOM, aucune boîte de dialogue | `contenu-18` |
| Historique | Sprint, labels, relations (dont INT-1 pour l'admin), statut, champs, description, commentaires, dans l'ordre | `contenu-19` |
| Clair, fr-FR, 390 px | Chips « Estimation : 3,5 », libellés traduits, panneau et backlog lisibles à 390 px | `contenu-20` à `contenu-24` |

## Défauts trouvés et corrigés pendant la vérification

| Défaut | Correction | Capture |
|---|---|---|
| Case à cocher d'une description ou d'un commentaire sur une ligne, son texte sur la suivante : le node view de TipTap ne pose que `data-checked`, la typographie visait `li[data-type=taskItem]` | `TaskItem` reçoit `data-type="taskItem"` (`markdown.ts`) ; test sur le rendu et l'éditeur | `contenu-16` |
| Chaque commentaire annoncé comme un champ de texte en lecture seule (TipTap pose `role="textbox"` par défaut) | Rendu en lecture seule sans ce rôle (`rich-text.tsx`) ; test | `contenu-18` |
| En français, le panneau affichait « 3.5 » alors que la carte affiche « 3,5 » | Le champ nombre reprend le séparateur décimal de la langue ; test (affichage, pas d'envoi sans modification) | `contenu-21` |

## Restes connus, non bloquants

- ~~Un super-admin qui n'est pas membre de l'espace apparaît « Un membre » comme auteur de ses commentaires et dans l'historique.~~ Corrigé le 2026-12-20 : il apparaît « Un administrateur », sans nom (l'API indique `authorIsSuperAdmin` / `actorIsSuperAdmin`). Vérifié sur WEB-8 (commentaire et onglet « Historique »).
- Deux onglets qui partagent les cookies : accepter une invitation dans l'un change la session de l'autre, qui garde la liste de projets en cache jusqu'au rechargement.
- La confirmation de retrait d'option ne nomme pas l'option (« Remove this option? »), contrairement à celle des labels.
- Le champ nombre ou texte du panneau est un champ encadré, alors que les autres propriétés sont des boutons sans bordure.
- Le bouton « Gras » de la barre de la description reste allumé quand l'éditeur n'a pas le focus et que le début du texte est en gras.
