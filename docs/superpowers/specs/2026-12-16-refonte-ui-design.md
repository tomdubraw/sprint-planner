# Refonte de l'interface web — design

Date : 2026-12-16. Statut : validé (« avance tout seul »).

## 1. Intention

Le socle (plan 1) est fonctionnel, mais l'interface est une suite de formulaires empilés : pas de navigation persistante, peu de densité, aucun repère visuel. Un utilisateur venu de Jira ne s'y retrouve pas et décroche.

But : une interface **simple et intuitive**, fortement inspirée de Kaneo (barre latérale, densité, panneau de tâche latéral, thème clair/sombre), qui garde les **habitudes Jira** sur ce que Kaneo n'a pas : le backlog découpé en sprints.

Succès : un utilisateur de Jira planifie un sprint (créer des tâches, les glisser dans « Sprint 3 », démarrer le sprint, suivre le board, terminer le sprint) sans explication.

Anti-buts : une copie de Jira (lourde, bleue, saturée) ; ajouter des fonctionnalités métier (l'API ne change pas) ; des animations qui gênent le travail.

## 2. Approches considérées

| Approche | Pour | Contre |
|---|---|---|
| **shadcn/ui + design inspiré de Kaneo, structure Jira pour backlog et sprints** (retenue) | Composants accessibles qu'on possède, même stack que Kaneo (Tailwind 4, Radix, dnd-kit, lucide), cohérence visuelle | Tous les écrans web sont à reprendre |
| Copier les fichiers de Kaneo | Rapide pour la coque | Front Kaneo couplé à son API Hono et à ses stores ; obligations de licence par fichier ; le backlog à sprints reste à écrire |
| Habillage Jira (Atlassian Design System) | Familiarité maximale | Lourd, contraire à « simple », dépendances massives |

Choix de l'utilisateur : base shadcn, inspiration forte de Kaneo avec **crédit limité** (une ligne dans le README ; aucun fichier copié tel quel), dnd-kit et lucide conservés, icônes animées.

## 3. Outils

- **shadcn/ui** (Tailwind 4, primitives Radix, style « new-york », couleur de base `zinc`), composants copiés dans `apps/web/src/components/ui/`.
- **@animateicons/react** (MIT) pour les icônes animées : 999 icônes Lucide, import fichier par fichier (`@animateicons/react/lucide/<nom>-icon`), animation au survol, respect de « réduire les animations ». Préféré à lucide-animated (469 icônes, 15 sur les 26 dont l'app a besoin contre 24). Icônes absentes : `lucide-react` (statiques).
- **sonner** (notifications), **cmdk** (palette ⌘K), **react-day-picker** via le `Calendar` shadcn (dates de sprint), **@fontsource-variable/geist** (police).
- **dnd-kit** conservé.

## 4. Principes visuels

- Thème **clair / sombre / système** (défaut : système), mémorisé dans `localStorage`. Palette neutre zinc, une couleur d'accent sobre, bordures fines, rayons `rounded-md`.
- Densité de travail : texte 14 px, lignes de tâche de 36 px, cartes compactes.
- Icônes 16 px ; une icône animée s'anime au survol de **son bouton ou de sa ligne entière**, pas seulement de l'icône.
- États vides explicatifs (ce que c'est, quoi faire, un bouton pour le faire), squelettes de chargement plutôt que « Loading… ».
- Dates toujours avec l'année quand elle diffère de l'année courante, formatées par `Intl` selon la langue (`30 déc. – 12 janv. 2027`).
- Toute action réussie ou échouée qui n'a pas de retour visuel immédiat affiche une notification (sonner).

## 5. Écrans

### 5.1 Coque (toutes les pages connectées)

```
┌──────────────┬──────────────────────────────────────────────┐
│ [É] Équipe ▾ │ ☰  Équipe / WEB Site web          [actions]  │
│ 🔍 Rechercher ⌘K │──────────────────────────────────────────│
│              │                                              │
│ Projets   +  │                 contenu                      │
│  WEB Site web│                                              │
│  INT Interne │                                              │
│ Membres      │                                              │
│              │                                              │
│ ＋ Inviter   │                                              │
│ ◐ thème  FR  │                                              │
│ (TH) Thomas ▾│                                              │
└──────────────┴──────────────────────────────────────────────┘
```

- **Barre latérale** (240 px, repliable ; repliée = cachée, bouton ☰ dans la barre du haut ; état mémorisé) :
  - sélecteur d'espace (menu : liste des espaces avec leur rôle, « Tous les espaces », « Créer un espace » pour un super-admin) ;
  - bouton « Rechercher » qui ouvre la palette ⌘K ;
  - section **Projets** de l'espace courant (clé en mono + nom, projet actif surligné, « + » si `project.create`) ;
  - **Membres** ;
  - pied : « Inviter » (si `member.invite`, ouvre la page Membres avec le dialogue d'invitation ouvert), bascule de thème, langue, menu utilisateur (initiales, nom, e-mail, se déconnecter).
- **Espace courant** : celui de l'URL (`/w/$workspaceId…`) ou celui du projet affiché (`project.workspaceId`).
- **Barre du haut** : fil d'Ariane (espace / projet), à droite les actions de la page.
- `/` redirige vers le dernier espace visité s'il est toujours accessible, sinon vers l'unique espace s'il n'y en a qu'un ; sinon la liste des espaces s'affiche.

### 5.2 Connexion et invitation

Carte centrée façon Kaneo : logo, titre, sous-titre, champs, bouton pleine largeur. Après connexion, l'URL devient `/` (aujourd'hui elle reste `/login`).

### 5.3 Espaces et projets

- Liste des espaces : grille de cartes (initiale, nom, rôle). Création d'espace (super-admin) dans un dialogue.
- Page d'un espace : grille des projets (clé, nom), « Nouveau projet » dans un dialogue ; la clé est proposée à partir du nom (initiales en majuscules, 2 à 5 lettres) et reste modifiable.

### 5.4 Projet : en-tête

Onglets en contrôle segmenté **Backlog | Board | Paramètres** (Paramètres si `project.update`). À droite : champ de filtre texte, filtre par assigné (rangée d'avatars cliquables, « Non assigné » inclus), bouton **Créer une tâche** (si `task.create_backlog`, crée dans le backlog via le dialogue de création rapide).

### 5.5 Backlog (structure Jira)

```
▾ Sprint 3   30 déc. – 12 janv. 2027   4 tâches  0/4 terminées   [Démarrer le sprint] ⋯
   ☐ ⠿ ⇧ WEB-2  Formulaire contact                                     (OL)
   ☐ ⠿ ═ WEB-5  Déploiement prod                                       ( )
   + Créer une tâche
▸ Sprint 4   …
[ + Créer un sprint ]
▾ Backlog   1 tâche
   ☐ ⠿ ⇈ WEB-4  Page mentions légales                                  (OL)
   + Créer une tâche
▸ Sprints terminés (1)
```

- Sections de sprint **repliables** (état mémorisé par projet). En-tête : chevron, nom, dates, badge de statut (Planifié / Actif), nombre de tâches, progression, puis l'action principale : « Démarrer le sprint » (sprint planifié, si `sprint.start`) ou « Terminer le sprint » (sprint actif, si `sprint.close`), et un menu ⋯ (Modifier — si `sprint.manage` —, Supprimer — si `sprint.delete`).
- Ligne de tâche : case à cocher (visible au survol ou dès qu'une sélection existe), poignée de glisser (au survol), icône de priorité, clé, titre, avatar de l'assigné (cercle pointillé si personne). Clic sur la ligne : ouvre le panneau de tâche.
- **Création rapide** « + Créer une tâche » en bas de chaque section (sprint planifié ou actif, et backlog) : un champ ; Entrée crée la tâche dans cette section et garde le champ ouvert pour la suivante ; Échap ou un titre vide referme. Visible si `task.create_backlog`.
- **Sélection multiple** : dès qu'une tâche est cochée, une barre flottante en bas : « N sélectionnées · Déplacer vers ▾ (sprints ouverts + Backlog) · ✕ ». Utilise `bulk-move-plan`.
- Sprint vide : zone pointillée « Glissez des tâches ici pour planifier ce sprint ».
- Glisser-déposer inchangé dans son comportement (dnd-kit, annonces clavier).

### 5.6 Board

- Au-dessus des colonnes : nom du sprint actif, dates, « N jours restants », « Terminer le sprint » (si `sprint.close`).
- Colonnes pleine hauteur, en-tête : nom, nombre de tâches. Cartes : clé, titre, icône de priorité, avatar. Bascule Board / Liste conservée (contrôle segmenté avec icônes).
- Aucun sprint actif : état vide « Aucun sprint actif — démarrez un sprint depuis le backlog pour suivre ses tâches ici », avec « Démarrer <prochain sprint planifié> » (si un sprint planifié existe et `sprint.start`) et « Aller au backlog ».

### 5.7 Panneau de tâche

`Sheet` à droite (720 px, plein écran sous 768 px), ouvert par le paramètre d'URL `?taskId=` sur les pages projet ; fermer retire le paramètre ; le lien est partageable.

```
┌ WEB-2 ─────────────────────────── 🔗  ⋯  ✕ ┐
│ Formulaire contact          │ Statut   ○ À faire  │
│                              │ Priorité ⇧ Haute    │
│ Description…                 │ Assigné  (OL) Olivia│
│                              │ Sprint   Sprint 3   │
│ Sous-tâches                  │                     │
└──────────────────────────────┴─────────────────────┘
```

Titre éditable en place (Entrée ou perte de focus enregistre), description en zone de texte auto-dimensionnée, propriétés à droite sous forme de menus déroulants avec icônes. Les droits actuels s'appliquent (`task.update`, `task.assign`, `task.move`). « Copier le lien » copie l'URL et notifie.

### 5.8 Palette ⌘K

`⌘K` / `Ctrl+K` partout. Groupes : **Projets** de l'espace courant, **Tâches** du projet affiché (clé + titre, recherche sur les deux), **Actions** (Créer une tâche, Aller au backlog, Aller au board, Changer de thème). Choisir une tâche ouvre son panneau.

### 5.9 Membres et paramètres du projet

Mêmes règles qu'aujourd'hui, présentées avec les composants shadcn : tableau des membres (avatar, nom, e-mail si visible, rôle en `Select`, accès aux projets, actions dans un menu ⋯), invitations en attente dans un second tableau, invitation dans un dialogue. Paramètres : colonnes du board dans une liste réordonnable avec badges « Terminée ».

## 6. Contraintes

- L'API ne change pas. Toute fonctionnalité de l'écran s'appuie sur les routes existantes.
- Aucune chaîne visible en dur : i18next, mêmes clés dans `fr-FR` et `en-US`.
- Accessibilité : contrôles clavier, focus visible, libellés ARIA sur les boutons-icônes, annonces du glisser-déposer conservées, animations coupées par « réduire les animations ».
- Tests : comportements nouveaux couverts en TDD (création rapide, barre de sélection, filtres, redirection de `/`, paramètre `taskId`, palette, format des dates, thème) ; tests existants mis à jour.
- Crédit : une ligne dans le README, « Interface inspirée de Kaneo (MIT) ».

## 7. Laissé au constructeur

Couleur d'accent exacte, icônes précises par usage, micro-espacements, libellés exacts tant qu'ils suivent le vocabulaire ci-dessus.
