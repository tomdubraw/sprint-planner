# Vérification visuelle : temps réel

Date : 2026-12-24. Deux sessions simultanées (Alice, super-admin et propriétaire ; Bob, éditeur) dans des onglets WebKit sans fenêtre, sur `pnpm --filter @sp/api dev` et `pnpm --filter @sp/web dev`. Bob passe par un relais local sur `127.0.0.1:5199` qui réécrit l'en-tête `Origin` : les onglets partagent leurs cookies par nom d'hôte. Les changements « de l'autre » sont faits par l'API avec sa session, pas à la souris. Espace et comptes de test supprimés ensuite.

Combinaisons couvertes : clair en-US et sombre fr-FR à 1365 px, clair et sombre fr-FR à 390 px (fiche avec conflit).

Les délais sont mesurés entre la réponse de l'écriture et l'affichage chez l'autre, sur la même machine.

| Étape | Résultat | Capture |
|---|---|---|
| Backlog : titre modifié par l'autre | Affiché en 54 ms | |
| Board : démarrage du sprint, carte déplacée | 65 ms ; 479 ms | |
| Liste : titre modifié | Affiché sans rechargement | `tr-liste-en` |
| Fiche ouverte : commentaire, description | 353 ms ; 247 ms | |
| Titre en cours de saisie, changé par l'autre | Le texte saisi reste ; Échap montre le titre récent | |
| Description modifiée des deux côtés | Encart en 202 ms, version récente en lecture seule, texte et focus conservés ; quitter le champ n'enregistre rien | `tr-conflit-en`, `tr-conflit-fr-sombre-390` |
| Fermer la fiche avec un conflit | Notification ; à la réouverture, texte et encart restaurés | `tr-texte-garde-en` |
| « Enregistrer mon texte » / « Prendre la version récente » | Texte enregistré, version augmentée ; version récente affichée ; focus dans l'éditeur | |
| Signal pendant un glisser-déposer | Rien ne bouge pendant 1,5 s ; mise à jour 94 ms après le dépôt, carte bien déplacée | |
| Deux projets reliés | « Bloquée » apparaît dans l'autre projet, et disparaît quand la tâche bloquante est terminée | |
| API arrêtée puis relancée | Écran conservé ; 4,1 s après la relance, le changement fait pendant la panne est affiché, et les signaux reprennent | |
| Tous les WebSockets refusés par un proxy local (en-US, clair, 1365 px) | Deux changements de l'autre affichés en 2,4 s et 10,6 s, sans avertissement | |
| Puis API arrêtée et relancée | Avertissement affiché en 4,7 s, page conservée ; retiré 8,1 s après la relance | |
| Projet renommé | Barre latérale de l'autre à jour en 431 ms | |
| Accès au projet retiré, membre retiré | « Introuvable » en 177 ms ; tâches effacées en 50 ms | `tr-acces-retire-fr` |
| Compte désactivé | Retour à la page de connexion en 101 ms | |

## Reste connu, non bloquant

- Après le retrait d'un membre, la barre latérale garde le nom des projets jusqu'à la navigation suivante ; leurs liens mènent à « Introuvable ».

## Non vérifié

- Deux moteurs de navigateur différents, un vrai proxy de production devant l'API, une session qui expire pendant que la page est ouverte (couvert par les tests d'API).
