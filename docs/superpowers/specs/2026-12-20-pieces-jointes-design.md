# Pièces jointes - design

Date : 2026-12-20. Plan 4 de la roadmap (« Pièces jointes », n° 3 de `2026-12-15-00-roadmap.md`). Complète la spec générale (`2026-12-15-sprint-planner-design.md`, §4.4 et §5).

Les éléments marqués **[choix]** sont des décisions prises par l'agent pendant la conception, que Thomas n'a pas tranchées explicitement ; il peut les remettre en cause à la lecture.

## Intention

Le cas d'usage principal est la **capture d'écran de bug collée** (Ctrl+V) dans la description d'une tâche ou dans un commentaire : elle doit apparaître tout de suite, à l'endroit du curseur, et rester lisible. Plus rarement, un fichier (typiquement un PDF : devis, cahier des charges) est joint à une tâche.

L'outil est partagé avec des clients : une pièce jointe ne doit jamais être lisible hors du périmètre de projet de la personne qui la demande.

## Objectifs

- Coller ou glisser une image dans l'éditeur riche (description ou commentaire) : envoi immédiat, image affichée dans le texte à l'endroit du curseur.
- Glisser un autre fichier (PDF…) dans l'éditeur : lien vers le fichier inséré dans le texte à l'endroit du dépôt (approche A).
- Une liste « Pièces jointes » par tâche, qui regroupe tous les fichiers de la tâche, qu'ils viennent de la description ou des commentaires, et permet de les supprimer (approche B).
- Une image s'agrandit au clic (plein écran).
- Stockage sur disque par défaut, S3 compatible (MinIO…) en option, par configuration.

## Non-objectifs (v1)

- Aperçu des PDF dans l'application (le PDF s'ouvre dans un nouvel onglet, dans la visionneuse du navigateur).
- Redimensionnement, recadrage ou annotation d'image ; vignettes générées côté serveur.
- Quotas par espace ou par utilisateur.
- Balayage périodique du stockage pour retrouver des fichiers sans ligne en base (voir « Suppression »).
- Pièces jointes ailleurs que dans une tâche (projet, espace, profil).
- Antivirus.

## Anti-objectifs

- Une pièce jointe accessible par une URL publique ou durable : chaque lecture vérifie la session et l'accès au projet, au moment de la lecture.
- Rouvrir l'affichage d'images arbitraires dans le texte riche : seules les images de nos pièces jointes s'affichent ; une URL d'image extérieure reste un lien (la protection XSS du plan 3 reste entière).
- Servir depuis notre origine un fichier que le navigateur pourrait exécuter (HTML, SVG, JavaScript…).

## Approches considérées

1. **Route de l'API qui vérifie l'accès et sert les octets, deux pilotes de stockage (disque, S3)** - **retenue**. Le texte porte une adresse stable `/api/attachments/{id}` ; chaque lecture passe par l'API, qui vérifie la session et l'accès au projet puis lit le fichier dans le pilote et le renvoie en flux. Révocation immédiate (un membre retiré ne lit plus rien dès la requête suivante), aucun lien qui expire dans le texte, S3 n'a jamais besoin d'être joignable par le navigateur. Coût : la bande passante des fichiers passe par l'API, négligeable à l'échelle visée (moins de 200 utilisateurs, captures et quelques PDF).
   - Variante écartée : rediriger vers une URL présignée S3 d'une minute. Le retrait d'accès ne serait plus immédiat (une URL déjà obtenue reste valable jusqu'à expiration).
2. **URLs signées écrites dans le texte** - écartée : une URL signée expire ; il faudrait réécrire les liens à chaque affichage ou signer pour longtemps, et un lien qui fuit resterait valable après le retrait d'un membre.
3. **Fichiers dans PostgreSQL** - écartée : des fichiers jusqu'à 25 Mo gonflent la base et ses sauvegardes ; la spec prévoit disque ou S3.

Thomas a choisi l'approche 1, en servant les octets par l'API quel que soit le pilote.

## Comportement

### Joindre

- **Coller** (Ctrl+V d'une image du presse-papiers, ou d'un fichier copié) ou **glisser-déposer** un ou plusieurs fichiers dans l'éditeur riche de la description ou d'un commentaire (y compris la zone « Écrire un commentaire » avant envoi, et un commentaire en cours de modification).
- Chaque fichier part aussitôt. Pendant l'envoi, un emplacement « Envoi de capture.png… » apparaît à la position d'insertion. À la réussite :
  - image affichable (PNG, JPEG, GIF, WebP, voir « Types ») : l'emplacement devient l'image ;
  - autre fichier : l'emplacement devient un lien vers le fichier, affiché avec une icône de fichier, son nom et sa taille (ex. « 📄 devis-v2.pdf · 340 Ko »).
- En cas d'échec (taille, type refusé, réseau, droit) : l'emplacement disparaît, le texte autour est intact, un message dit pourquoi (« Le fichier dépasse 25 Mo », « Ce type de fichier n'est pas accepté », « L'envoi a échoué »).
- La description s'enregistre comme aujourd'hui (au blur / à la sortie de l'éditeur) : le fichier existe dès la fin de l'envoi, même si le texte qui le référence n'est pas encore enregistré. Un commentaire jamais envoyé laisse donc son fichier dans la liste B (voir « Liste »).
- **Bouton « Joindre un fichier »** dans la liste B **[choix]** : sélecteur de fichiers natif ; le fichier rejoint la liste sans être inséré dans un texte. Utile pour un PDF qu'on ne veut pas placer dans la description.

### Afficher

- Dans le texte riche (description, commentaires, et leur rendu en lecture seule), une image de pièce jointe s'affiche à sa taille naturelle, plafonnée à la largeur du texte et à 384 px de haut (une capture de téléphone ne repousse pas la suite du texte). Au clic : affichage plein écran (fond assombri, Échap ou clic pour fermer, bouton « Ouvrir l'original » qui ouvre le fichier dans un nouvel onglet).
- Un lien de pièce jointe non image s'ouvre dans un nouvel onglet (PDF : visionneuse du navigateur ; autres types : téléchargement).
- Une référence à une pièce jointe supprimée (ou inaccessible) s'affiche comme un encart « Fichier supprimé » à la place de l'image ou du lien, sans casser le reste du texte.

### Liste « Pièces jointes » (B)

- Section du panneau de tâche, sous la description, **repliée par défaut** **[choix]**, avec le nombre de fichiers dans son titre (« Pièces jointes (3) ») ; absente quand la tâche n'a aucun fichier et que l'utilisateur ne peut pas en joindre.
- Le panneau charge la liste dès l'ouverture de la tâche, même section repliée **[choix]** : le texte riche s'en sert pour la taille des fichiers et pour « Fichier supprimé ». Un envoi ou une suppression rafraîchit la liste et l'historique de la tâche.
- Une ligne par fichier, du plus ancien au plus récent : icône (vignette réduite pour une image, icône de fichier sinon), nom, taille, origine (« description » ou « commentaire »), auteur de l'envoi et date relative. Clic : comme dans le texte (plein écran pour une image, nouvel onglet sinon).
- Bouton de suppression par ligne, avec confirmation qui nomme le fichier. Supprimer retire le fichier du stockage ; ses références dans les textes deviennent « Fichier supprimé ». Le texte n'est pas réécrit.

### Historique

- `attachment_added` et `attachment_removed` dans l'historique de la tâche, avec le nom du fichier (« Olivia a joint capture.png », « Olivia a supprimé la pièce jointe capture.png ») **[choix]**.
- Supprimer la tâche ne journalise rien de plus (cohérent avec les cascades existantes).
- `task_activity.type` est un texte libre : pas de migration pour ces deux types ; le front les ajoute à son rendu de l'historique (FR, EN).

## Droits

Aucune nouvelle permission dans le catalogue **[choix]** : les droits suivent l'endroit où l'on joint.

| Action | Condition |
|---|---|
| Lire un fichier (`GET /api/attachments/{id}`) et la liste | Accès au projet de la tâche (comme lire la tâche) |
| Joindre depuis la description ou le bouton de la liste | `task.update` sur la tâche (portée « les miennes » : auteur de la tâche) |
| Joindre depuis un commentaire (nouveau ou en modification) | `comment.create` |
| Supprimer | L'auteur de l'envoi, ou `task.update` en portée « toutes » |

- **Contrat d'envoi [choix]** : `POST /api/tasks/{taskId}/attachments`, multipart, un champ `source` (`description` ou `comment`) et un champ fichier. L'API applique la permission qui correspond à `source` ; la valeur envoyée par le client ne donne donc aucun droit de plus que ceux qu'elle désigne.
- Portée « les miennes » : l'auteur d'une tâche est celui qui l'a créée, même si elle est réassignée (spec générale §4.5). On réutilise `assertCan(m, "task.update", task.authorId)` comme les autres routes.
- Joindre pendant la modification d'un commentaire demande `comment.create`, quel que soit l'auteur du commentaire modifié **[choix]** : le fichier appartient à la tâche, pas au commentaire.
- Un auteur d'envoi retiré du projet reçoit 404 comme pour toute lecture : la règle de suppression ne demande rien de plus.
- Un sprint clos ne bloque ni la modification de la description ni les commentaires aujourd'hui : il ne bloque pas non plus les pièces jointes.
- Un projet invisible répond 404 (pas 403), pour la lecture comme pour l'écriture, comme le reste de l'API.
- La tâche déplacée vers un autre projet emporte ses pièces jointes ; l'accès se juge sur le projet **actuel** de la tâche.

## Types et tailles

- Taille maximale par fichier : `ATTACHMENT_MAX_BYTES`, 25 Mo par défaut (26 214 400 octets). Au-delà : 413, le flux est coupé dès que la limite est franchie (pas de fichier partiel conservé).
- Durée maximale d'une requête : `REQUEST_TIMEOUT_MS`, 10 minutes par défaut (25 Mo passent à 42 Ko/s). Un envoi qui n'est pas reçu en entier dans ce délai, par exemple un client qui cesse d'émettre sans fermer la connexion, reçoit 408 ; le fichier partiel n'est pas conservé. À relever avec `ATTACHMENT_MAX_BYTES`.
- Un seul fichier par requête d'envoi ; le front envoie plusieurs fichiers en parallèle (au plus 3 à la fois **[choix]**).
- **Type réel** déterminé par l'API d'après les premiers octets (signature), jamais d'après l'extension ou le `Content-Type` du client :
  - images affichables : PNG, JPEG, GIF, WebP ;
  - PDF ;
  - tout le reste est un fichier « générique ».
- **Refusés** (400, « Ce type de fichier n'est pas accepté ») : exécutables et scripts, d'après la signature (PE/`MZ`, ELF, Mach-O, `#!`) **et** d'après l'extension (`.exe`, `.msi`, `.bat`, `.cmd`, `.com`, `.scr`, `.ps1`, `.sh`, `.app`, `.dmg`, `.jar`, `.js`, `.vbs`, `.dll`) **[choix]**.
- SVG, HTML et tout type générique : acceptés mais **toujours servis en téléchargement** (`Content-Disposition: attachment`), jamais affichés en ligne.

## Service des fichiers

`GET /api/attachments/{id}` :

- vérifie session et accès au projet actuel de la tâche à chaque requête ; 404 sinon ;
- `Content-Type` : le type déterminé à l'envoi (image, `application/pdf`, sinon `application/octet-stream`) ;
- `Content-Disposition` : `inline` pour les images affichables et le PDF, `attachment` pour le reste, avec le nom d'origine encodé (`filename*=UTF-8''…`) ;
- `X-Content-Type-Options: nosniff` et `Content-Security-Policy: sandbox; default-src 'none'` (le fichier ne peut rien exécuter même ouvert seul dans un onglet) ;
- `Cache-Control: private, no-cache` avec `ETag` (l'identifiant, le fichier ne change jamais) : le navigateur revalide à chaque affichage, donc l'accès est revérifié, mais reçoit un 304 sans retransférer les octets ;
- prend en charge `Range` pour le PDF (visionneuse du navigateur) **[choix du constructeur s'il n'est pas trivial avec un pilote ; sinon flux complet]**.

## Stockage

- Interface de pilote (`put(key, flux)`, `get(key)` en flux, `delete(key)` sans erreur si la clé n'existe plus), choisie par configuration au démarrage :
  - `STORAGE_DRIVER=disk` (défaut) : `STORAGE_DIR` (défaut `./data/attachments`, volume Docker en production) ;
  - `STORAGE_DRIVER=s3` : `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_FORCE_PATH_STYLE` (MinIO).
- La clé de stockage est générée par l'API (identifiant aléatoire, jamais le nom d'origine) ; le nom d'origine n'est qu'une donnée en base.
- Le docker compose de dev gagne un service MinIO pour tester le pilote S3 ; le pilote par défaut reste le disque.
- Les tests d'intégration de l'API utilisent le pilote disque dans un répertoire temporaire ; le pilote S3 a ses propres tests contre MinIO (Testcontainers).

## Données

Table `attachment` :

| Colonne | Contenu |
|---|---|
| `id` | identifiant (cuid2), aussi utilisé dans l'URL |
| `task_id` | tâche, `on delete cascade` |
| `source` | `description` ou `comment` (origine affichée dans la liste) |
| `uploader_id` | auteur de l'envoi (référence `user`, sans cascade, comme `author_id` des commentaires) |
| `filename` | nom d'origine, nettoyé (sans chemin, caractères de contrôle retirés, 255 caractères max) |
| `kind` | `image`, `pdf` ou `file` |
| `mime_type` | type servi |
| `size` | octets |
| `storage_key` | clé dans le pilote |
| `created_at` | date d'envoi |

Pas de lien vers un commentaire précis : un fichier collé dans un commentaire pas encore envoyé n'a pas de commentaire auquel se rattacher.

## Texte riche

- Les références sont du Markdown standard, stocké tel quel :
  - image : `![capture.png](/api/attachments/{id})` ;
  - autre fichier : `[devis-v2.pdf](/api/attachments/{id})`.
- L'éditeur et le rendu en lecture seule partagent `richTextExtensions` (`apps/web/src/components/rich-text/markdown.ts`) : le nœud image et la règle de lien changent à un seul endroit. Les identifiants sont des cuid2 (minuscules et chiffres).
- Le schéma TipTap gagne un nœud image **restreint** : il n'est créé que si l'URL correspond exactement à `^/api/attachments/[a-z0-9]+$`. Toute autre image Markdown garde le comportement actuel (texte / lien). `safeHref` accepte en plus ce chemin relatif exact pour les liens.
- Le rendu reconnaît un lien vers `/api/attachments/{id}` comme pièce jointe : icône, nom (texte du lien) et taille (lue dans la liste de la tâche, absente si la liste n'est pas chargée).
- « Fichier supprimé » : une référence dont l'identifiant n'est pas dans la liste des pièces jointes de la tâche (liste chargée) est rendue comme l'encart. Pour une image dont le chargement échoue (404), même encart.
- Aucun autre consommateur du Markdown aujourd'hui (pas d'export, pas d'e-mail, pas de recherche). Les plans à venir qui en produiront (notifications par e-mail, recherche, API publique) devront traiter ces chemins relatifs, qui n'ont de sens que dans l'application connectée.

## Suppression

- Une ligne `attachment` disparaît de trois façons : suppression unitaire (liste B), suppression de la tâche (et de ses sous-tâches), suppression du projet ou de l'espace (cascades existantes). Lire les clés de stockage avant le `DELETE` laisserait une fenêtre : un envoi validé entre la lecture et le `DELETE` serait effacé en base par la cascade sans que son fichier le soit.
- **Corbeille du stockage** : un déclencheur `AFTER DELETE` sur `attachment` inscrit la `storage_key` de chaque ligne supprimée dans une table `storage_garbage`, dans la même transaction, quel que soit le chemin (suppression directe ou cascade). Une ligne qui disparaît laisse toujours sa clé dans la corbeille ; une transaction annulée n'y laisse rien.
- **Purge** : après validation de chaque suppression (pièce jointe, tâche, projet, espace) et au démarrage de l'API, les fichiers de la corbeille sont retirés du stockage, puis leurs clés de la corbeille. Un échec (stockage injoignable) est journalisé, n'échoue pas la requête et laisse la clé dans la corbeille pour la purge suivante.
- **Envoi concurrent d'une suppression** : le fichier est écrit dans le stockage avant l'insertion de la ligne. Si la tâche a disparu entre-temps (ou disparaît sous le verrou de la suppression), l'insertion échoue sur la clé étrangère : l'API retire le fichier qu'elle vient d'écrire et répond 404.
- Un envoi interrompu ou refusé (taille, type) ne laisse ni ligne ni fichier. Seul un arrêt brutal du serveur entre l'écriture du fichier et l'insertion peut laisser un fichier sans ligne (illisible) ; le balayage du stockage reste hors périmètre.
- Un commentaire supprimé ne supprime pas les fichiers qu'il référençait : ils restent dans la liste B, supprimables.

## Interface - textes

En français et en anglais, comme le reste de l'application : section « Pièces jointes », « Joindre un fichier », « Envoi de {{name}}… », « Fichier supprimé », « Ouvrir l'original », messages d'erreur ci-dessus, confirmation « Supprimer {{name}} ? », lignes d'historique.

## Laissé au constructeur

- Bibliothèque d'envoi multipart côté Fastify (`@fastify/multipart` attendu) et client S3 (`@aws-sdk/client-s3` attendu).
- Détection de signature (petite table maison ou bibliothèque, au choix).
- Forme exacte de l'emplacement d'envoi dans TipTap (décoration ou nœud temporaire), pourvu qu'il ne soit jamais enregistré dans le Markdown.
- Découpage en tâches du plan, ordre d'implémentation.
- Prise en charge de `Range` (voir « Service des fichiers »).

## Vérification attendue

- Tests d'intégration API : chaque ligne du tableau des droits, y compris 404 pour un projet invisible et pour une tâche déplacée vers un projet invisible ; taille (413 sans fichier conservé) ; types refusés (signature et extension) ; en-têtes de service (disposition, `nosniff`, CSP, cache) ; suppression (fichier retiré après validation ; cascades de tâche, de projet et d'espace ; échec de purge rattrapé à la purge suivante ; envoi concurrent d'une suppression de tâche, entrelacement forcé) ; historique.
- Pilote S3 contre MinIO.
- Front : collage et dépôt (emplacement, remplacement, échec), image restreinte aux URLs de pièces jointes (une image extérieure reste un lien), « Fichier supprimé », liste B (droits, suppression), plein écran.
- Navigateur : coller une vraie capture dans une description et dans un commentaire, joindre un PDF, l'ouvrir, supprimer une image référencée, vérifier qu'un membre limité à un autre projet reçoit 404 sur l'URL.
