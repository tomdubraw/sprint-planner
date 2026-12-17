# Vérification visuelle — plan 2 (refonte de l'interface)

Date : 2026-12-16. Navigateur WebKit piloté par l'agent, sur `docker compose up -d`, `pnpm --filter @sp/api dev` et `pnpm --filter @sp/web dev`, base de dev existante (espace « Équipe », projet « Site web »). Connexion en propriétaire (`owner@sp.test`). Glisser-déposer fait à la souris par une suite d'événements pointeur progressifs (appui, déplacements, relâchement), qui passe par le `PointerSensor` de l'application.

Combinaisons couvertes : clair et sombre, en-US et fr-FR, 1365 px et 390 px.

## Parcours : OK

| Étape | Résultat | Capture |
|---|---|---|
| Connexion | Écran de connexion centré, puis redirection vers l'espace | `refonte-01`, `refonte-02` |
| Backlog | Sprint actif avec dates, statut, progression ; backlog séparé ; sprints terminés repliés | `refonte-03` |
| Créer un sprint | « Sprint 3 » planifié, zone « Glissez des tâches ici » | `refonte-04` |
| Glisser dans un sprint vide | La ligne suit le pointeur (DragOverlay) et tombe dans Sprint 3 | `refonte-04` |
| Création rapide | Deux titres tapés à la suite (Entrée), le champ reste ouvert | `refonte-05` |
| Board, panneau | Statut « Terminé » et échéance choisie au calendrier ; la carte affiche la date | `refonte-08`, `refonte-09` |
| Terminer le sprint | Bilan « 1 terminée, 4 non terminées », report vers Sprint 3, état vide « Démarrer Sprint 3 » | `refonte-12` |
| Démarrer | Calendrier localisé (fr : semaine du lundi), toast « Sprint 3 est démarré. » | `refonte-13`, `refonte-14` |
| Glisser sur le board | Vers une colonne vide et réordonner dans une colonne | `refonte-15`, `refonte-21` |
| Terminer depuis le board | Select « Backlog », toast « Sprint 3 completed. », historique des 3 sprints | `refonte-23` à `refonte-26` |
| Barre de sélection | 4 tâches cochées, « Déplacer vers » Sprint 4, sélection vidée | `refonte-28` |
| Déposer entre deux cartes | La carte prend la 2ᵉ place de la colonne | `refonte-29`, `refonte-30` |
| « Create task » depuis le board | Ouvre le dialogue de création du backlog, `?newTask` retiré de l'URL | `refonte-31` |
| Palette ⌘K | Recherche des tâches du projet affiché | `refonte-20` |
| Membres, barre latérale mobile | Tableau défilant à 390 px, barre latérale en surimpression | `refonte-18`, `refonte-19` |

## Défauts trouvés et corrigés pendant la vérification

| Défaut | Correction | Capture |
|---|---|---|
| Board : déposer une carte sur une colonne vide ne faisait rien (colonnes hautes, `closestCorners` préférait les cartes de la colonne d'origine) | Détection `pointerWithin`, affinée sur les cartes de la colonne visée, puis `closestCorners` pour le clavier (`board-collision.ts`, testée) | `refonte-21`, `refonte-30` |
| Board : la carte glissée passait sous les cartes suivantes | `DragOverlay` comme au backlog | `refonte-15` |
| Board : 4ᵉ colonne coupée à 1365 px | Colonnes `min-w-64 flex-1` | `refonte-21` (avant : `refonte-07`, `refonte-10`, `refonte-14`) |
| Dialogue de clôture : `<select>` natif et « tâche(s) » | Select shadcn, pluriels i18next ; hook de clôture partagé backlog/board avec toast | `refonte-23`, `refonte-24` (avant : `refonte-06`, `refonte-11`) |
| Libellés « Close sprint » (board) et « Complete sprint » (backlog) | « Complete sprint » partout en anglais | `refonte-23` |
| Panneau à 390 px : la description repoussait les propriétés en bas d'écran | Propriétés sous le titre en dessous de `md` | `refonte-17` |
| En-tête de projet à 390 px : actions coupées, filtre tronqué | Actions qui passent à la ligne, filtre sur toute la largeur | `refonte-16`, `refonte-22`, `refonte-27` |
| Initiales d'avatar invisibles en sombre | Couleur stable par personne | `refonte-16` |
| Champs de date natifs affichant la date du jour quand ils sont vides | Calendrier avec « Aucune date » et bouton d'effacement | `refonte-08` |

## Restes connus, non bloquants

- Passer de 1365 px à 390 px avec la barre latérale ouverte la laisse ouverte en surimpression (un téléphone charge la page barre fermée).
- À 390 px, le tableau des membres défile horizontalement.
