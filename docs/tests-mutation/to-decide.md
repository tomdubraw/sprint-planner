# To decide

Suspected bugs, possible false positives and dead code found while killing mutants. No test freezes these behaviours and no code was changed: the expected business behaviour is the developer's call. Keep decided entries with their decision.

## Open

## Decided

### D2 — Un corps multipart sans frontière de fin fait attendre la requête indéfiniment (plan 4, upload)

**Le constat.** Un client qui commence un envoi puis cesse d'émettre sans fermer la connexion gardait la requête ouverte sans limite : Fastify règle `requestTimeout` à 0 par défaut, ce qui désactive le délai de 5 minutes de Node. Reproduit sur un vrai socket (`upload-timeout.test.ts`, rouge avant le correctif : requête toujours ouverte, et serveur qui ne se ferme plus).

**Décision (Thomas, 2026-12-22) : délai côté serveur.** `REQUEST_TIMEOUT_MS`, 10 minutes par défaut : au-delà, 408 et fichier partiel supprimé. Piège rencontré : Node ignore `requestTimeout` si `headersTimeout` le dépasse ; `headersTimeout` suit donc `min(60 s, délai)`.

### D1 — Un nom de fichier tronqué peut se terminer par un point et redevenir un `.exe` (plan 4, `apps/api/src/attachments/file-type.ts`)

**Le trou.** `sanitizeFilename` retirait les points et espaces finals (ignorés par Windows : `a.exe.` s'ouvre comme `a.exe`) **avant** la coupe à 255 caractères. Le nom `"a" × 250 + ".exe.b"` (extension `.b`, acceptée) était coupé en `"a" × 250 + ".exe."` : extension vide pour `sniffType`, donc accepté, puis ouvert comme un `.exe` sous Windows.

**Décision (Thomas, 2026-12-21) : corrigé.** La coupe se fait d'abord, puis le retrait des points et blancs finals (`\s`, espaces insécables compris), puis le repli `fichier`. Le nom ne peut plus finir par un point : les cas `.` et `..` du repli sont retirés. Test : `file-type.test.ts`, « never leaves … at the end after capping » (point, espace, espace insécable), rouge avant le correctif.
