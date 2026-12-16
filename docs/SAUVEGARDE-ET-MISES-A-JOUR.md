# Sauvegarde, restauration et mises à jour

## Où sont les données

Toutes les données (comptes, contacts, réservations, messages, factures, dépenses) sont dans la base PostgreSQL
Supabase, pas dans les téléphones. Changer de téléphone ou réinstaller l'application ne fait rien perdre : il suffit
de se reconnecter.

## Sauvegardes

| Niveau | Comment | Fréquence |
|---|---|---|
| 1. Copie personnelle | Dans l'application : Plus › **Sauvegarde de mes données** → fichier JSON. Factures : export **Excel** et **PDF** | À la demande |
| 2. Sauvegarde complète automatique | Dépôt GitHub **privé** dédié : export `pg_dump` chiffré (AES-256), conservé 90 jours, puis restauré dans une base temporaire pour vérification | Chaque jour |
| 3. Maintien en activité | Workflow `keepalive.yml` : évite la mise en pause d'un projet Supabase gratuit inactif 7 jours | Tous les 3 jours |

### Sauvegarde automatique (niveau 2)

La tâche, ses secrets et les copies sont dans un dépôt privé. Ne jamais déposer de sauvegarde, même chiffrée, dans ce
dépôt public : toute personne connectée à GitHub pourrait la télécharger.

### Restaurer

1. Télécharger le fichier `sauvegarde-AAAA-MM-JJ.dump.enc` (dépôt privé : onglet Actions → exécution → Artifacts).
2. Déchiffrer : `openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -in sauvegarde-….dump.enc -out base.dump` (le mot de
   passe est demandé). Copies antérieures au 16 décembre 2026, 13 h 46 UTC incluse : ancien mot de passe, sans `-iter 600000`.
3. Restaurer dans le projet (ou dans un nouveau projet Supabase) :
   `pg_restore --clean --if-exists --no-owner -d "URI_DE_LA_BASE" base.dump`
4. En cas de nouveau projet, mettre à jour l'adresse et la clé dans `app/js/config.js`.

Ces étapes demandent un ordinateur ; Claude peut les exécuter pour vous à partir du fichier.

## Suivi des erreurs (Sentry)

- Les plantages arrivent dans le projet Sentry `mon-chauffeur` (organisation `willnvest`, serveurs en Europe, offre gratuite, 30 jours).
- `app/js/lib/erreurs.js` reconstruit chaque envoi à partir d'une liste autorisée. Ajouter un champ impose de compléter
  `tests/unit/erreurs.test.mjs`, `tests/ui/erreurs.mjs` et la page Confidentialité.
- `app/vendor/erreurs.min.js` : `@sentry/browser` 11.27.0 (MIT), version « erreurs seules », sans la ligne `sourceMappingURL`.
  Empreinte de l'original vérifiée : `sha384-XiZTam6We4YwWupp2e8dAT8iBJ20X7T61cRNZt+B+IWl+uNI8pWrSLb8oq/1ww+T`.
- Arrêt immédiat : désactiver la clé du projet dans Sentry. L'application continue de fonctionner.

## Mises à jour de l'application

- **Interface** : modifier les fichiers de `app/`, incrémenter `APP_VERSION` (`app/js/config.js`) et `VERSION`
  (`app/sw.js`), envoyer sur GitHub. La publication est automatique ; les téléphones chargent la nouvelle version au
  lancement suivant (stratégie « réseau d'abord » du service worker). Aucune réinstallation.
- **Base de données** : ajouter un fichier `supabase/migrations/AAAAMMJJ0000NN_description.sql` qui **ajoute ou modifie**
  (jamais de `drop table`, `delete` ou `truncate` sur des données utilisateurs), et qui se termine par
  `insert into public.schema_version …`. L'exécuter une fois dans l'éditeur SQL. Avant : lancer `tests/run-all.sh`.
- **Compatibilité** : déployer la migration de base **avant** l'interface qui l'utilise ; une ancienne interface doit
  continuer à fonctionner avec la nouvelle base (ajouter des colonnes facultatives plutôt que renommer).
- La version de base installée se lit dans la table `schema_version`.
