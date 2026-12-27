# Vérification visuelle : recherche, « Mes tâches » et filtres

Date : 2026-12-26. Compte super-admin de test, WebKit sans fenêtre, `pnpm --filter @sp/api dev` et `pnpm --filter @sp/web dev` sur une copie de la base de dev. Espace de test « Lot A », deux projets.

Combinaisons couvertes : clair en-US et sombre fr-FR à 1365 px, clair et sombre fr-FR à 390 px (aucun défilement horizontal de la page).

| Étape | Résultat | Capture |
|---|---|---|
| Recherche par l'API : `factures`, `conexion`, `remboursement`, `100%`, `bou-2`, `2` | La bonne tâche chaque fois | |
| Recherche de `motcache`, présent dans la seule adresse `https://exemple.test/a_(b)/motcache` | Aucun résultat | |
| Palette : `factures` depuis un autre projet, puis Entrée | « Facture fournisseur » trouvée, sa fiche s'ouvre dans le backlog de son projet | `rf-palette-en` |
| Mes tâches | Tri par échéance, retard écrit en toutes lettres, espace sous le projet ; les terminées à la fin sur demande | `rf-mes-taches-en`, `rf-mes-taches-fr-sombre` |
| Condition ajoutée au clavier seul (champ, valeur, Échap) | Tâches filtrées, focus rendu au bouton « Filtrer » | |
| Avatar puis puce « Assigné » | Même condition, ajoutée et retirée | |
| Champ choisi sans valeur, menu fermé | La puce vide disparaît | |
| Échéance « en retard », puis « 7 prochains jours » | 1 tâche, puis 2 | `rf-filtre-date-fr-sombre-390` |
| Passage du backlog au board, puis à la liste | Même puce, mêmes tâches | `rf-board-filtre-en` |
| Changement de projet, rechargement | Filtre effacé | |
| Filtre enregistré, label supprimé, filtre appliqué | Puce « valeur supprimée », décochable | |
| Carte déplacée sous filtre, à la souris puis au clavier (poignée) | Bonne colonne, les tâches masquées ne bougent pas | |

## Reste connu, non bloquant

- Rouvrir « Filtrer » pendant l'animation de fermeture du menu précédent, puis le fermer, laisse le focus sur la page et non sur le bouton.
- À 390 px, les colonnes de « Mes tâches » après le projet se lisent en faisant défiler le tableau.

## Non vérifié

- Lecteur d'écran, autre moteur que WebKit, compte limité à certains projets (couvert par les tests d'API).
