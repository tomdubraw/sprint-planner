# Vérification visuelle — plan 4 (pièces jointes)

Date : 2026-12-20. Navigateur WebKit piloté par l'agent, sur `docker compose up -d` (postgres, Mailpit, MinIO), `pnpm --filter @sp/api dev` et `pnpm --filter @sp/web dev`, base de dev existante (espace « Équipe », projets « Site web » (WEB) et « Interne » (INT)). Connexion en super-admin (`admin@sp.test`), qui n'est pas membre de l'espace. Le PDF est ouvert dans Chrome 159 (visionneuse intégrée). Les fichiers arrivent par de vrais événements `paste` et `drop` portant des `File` (capture PNG réelle de 108 Ko, PDF d'une page de 18 Ko) ; pour voir l'emplacement provisoire, l'envoi est retardé de 3 s dans la page.

Combinaisons couvertes : clair fr-FR à 1365 px pour le parcours, sombre en-US à 1365 px, clair fr-FR à 390 px. Pilote disque pour le parcours, pilote S3 (MinIO) pour la reprise des étapes 1 et 3.

## Parcours : OK

| Étape | Résultat | Capture |
|---|---|---|
| Capture collée dans une description | « Envoi de capture-bug.png… » à l'emplacement du curseur, puis l'image (1400 × 1000) ramenée à la largeur du texte ; Markdown enregistré `![capture-bug.png](/api/attachments/…)`, relu après rechargement | `pj-envoi-en-cours`, `pj-clair-fr-1365` |
| Capture collée dans un commentaire | Image insérée dans le commentaire, publiée ; origine « commentaire » dans la liste | `pj-clair-fr-1365` |
| Plein écran | Clic sur l'image : visionneuse à la taille de l'écran, « Ouvrir l'original » ; Échap ferme la visionneuse et laisse le panneau ouvert | `pj-sombre-en-plein-ecran` |
| PDF par le bouton de la liste | `devis-client.pdf` ajouté à la liste (icône, 18 Ko, origine, auteur, date) | `pj-clair-fr-1365` |
| PDF déposé dans la description | Lien `devis-final.pdf (18 Ko)` inséré à l'endroit du dépôt | `pj-envoi-en-cours` |
| PDF dans un nouvel onglet | La visionneuse de Chrome affiche le document ; réponse `application/pdf`, `inline`, `Content-Security-Policy: sandbox; default-src 'none'`, `nosniff`, `private, no-cache`. `sandbox` ne gêne pas la visionneuse : aucun changement | `pj-pdf-chrome` |
| Supprimer une image référencée | Confirmation « Supprimer capture-bug.png ? » ; la description affiche « Fichier supprimé », le texte n'est pas réécrit | — |
| Historique | « Un administrateur a joint … » pour chaque envoi, « Un administrateur a supprimé la pièce jointe capture-bug.png » | — |
| Membre limité à INT | Invité par l'API (e-mail lu dans Mailpit), connecté : une pièce jointe de WEB, une pièce jointe supprimée et un identifiant inventé répondent tous `404` avec le même corps ; son propre projet répond `200` | — |
| Fichier de 26 Mo | Toast « Le fichier dépasse 25 Mo. » avec le nom ; rien dans la liste | — |
| `setup.exe` | Toast « Ce type de fichier n'est pas accepté. » ; rien dans la liste | — |
| Pilote S3 | Capture collée : l'objet (108 Kio) apparaît dans le bucket `attachments` de MinIO (`mc ls`), l'image s'affiche ; suppression par la liste : « Fichier supprimé » dans la description, bucket vide | — |
| Sombre, en-US | « Attachments (3) », « an administrator », « 18 KB », « Attach a file » | `pj-sombre-en-1365` |
| Clair, fr-FR, 390 px | Image à la largeur du panneau, lignes de la liste sur deux niveaux (nom, puis détails qui passent à la ligne) | `pj-clair-fr-390`, `pj-clair-fr-390-liste` |

## Défauts trouvés et corrigés pendant la vérification

| Défaut | Correction | Capture |
|---|---|---|
| Fichier collé dans un éditeur vide : « Envoi de … » et le texte d'invite (« Écrire un commentaire… ») dessinés l'un sur l'autre | Le texte d'invite est masqué tant qu'un envoi est en cours, et revient si l'envoi échoue ; test | `pj-defaut-chevauchement`, `pj-envoi-en-cours` |
| PDF déposé sous l'image d'une description : fichier envoyé (présent dans la liste) mais aucun lien inséré. La position du dépôt tombait entre deux blocs, où un lien ne peut pas s'insérer ; même cas pour un collage après Ctrl+A | Le point d'insertion est ramené à la position de texte la plus proche au dépôt, puis de nouveau à l'insertion ; tests (dépôt et collage, lien et image) | `pj-defaut-depot-perdu`, `pj-envoi-en-cours` |
| Description faite d'une seule image : le paragraphe de TipTap sortait l'image de son paragraphe, ce qui donnait un document invalide (erreur dès qu'on éditait autour) | Paragraphe qui garde l'image ; Markdown inchangé ; test | — |
| Super-admin hors de l'espace affiché « un membre » comme auteur d'un envoi | L'API indique `uploaderIsSuperAdmin`, comme pour les commentaires : « un administrateur » ; tests API et web | `pj-clair-fr-1365` |
| Liste : les détails (taille, origine, auteur, date) gardaient leur largeur et le nom tombait à ~100 px (« capture-c… ») | Nom sur toute la largeur, détails sur une seconde ligne | `pj-clair-fr-1365`, `pj-clair-fr-390-liste` |

## Restes connus, non bloquants

- La vignette d'une image dans la liste est l'image entière recadrée au centre (`object-cover`) : pour une capture d'écran, on voit souvent une zone blanche.
- Un commentaire envoyé pendant qu'un fichier part encore est publié sans le fichier ; le fichier reste dans la liste (origine « commentaire »).
- Une image web copiée dont le presse-papiers enveloppe l'`<img>` dans autre chose que `<meta>` ou des commentaires HTML est traitée comme un collage de texte : l'image étrangère est ignorée, rien n'est envoyé (lu dans le code, pas reproduit ; à vérifier sous Windows).
- Changer de pilote de stockage ne migre rien : les fichiers envoyés sur disque sont illisibles une fois l'API passée sur S3 (vignettes vides dans la liste).
