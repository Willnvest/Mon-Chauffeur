# Sauvegarde, restauration et mises à jour

## Où sont les données

Toutes les données (comptes, contacts, réservations, messages, factures, dépenses) sont dans la base PostgreSQL
Supabase, pas dans les téléphones. Changer de téléphone ou réinstaller l'application ne fait rien perdre : il suffit
de se reconnecter.

## Sauvegardes

| Niveau | Comment | Fréquence |
|---|---|---|
| 1. Copie personnelle | Dans l'application : Plus › **Sauvegarde de mes données** → fichier JSON. Factures : export **Excel** et **PDF** | À la demande |
| 2. Sauvegarde complète automatique | Workflow GitHub `sauvegarde.yml` : export `pg_dump` chiffré (AES-256), conservé 90 jours | Chaque nuit |
| 3. Maintien en activité | Workflow `keepalive.yml` : évite la mise en pause d'un projet Supabase gratuit inactif 7 jours | Tous les 3 jours |

### Activer la sauvegarde automatique (niveau 2)

1. Supabase → https://supabase.com/dashboard/project/afzhwaezrxfiyqbevzqz/settings/database →
   *Connection string* → **URI** (remplacer `[YOUR-PASSWORD]` par le mot de passe de la base).
2. GitHub → https://github.com/Willnvest/mon-chauffeur/settings/secrets/actions → **New repository secret** :
   - `SUPABASE_DB_URL` = l'URI ci-dessus ;
   - `SAUVEGARDE_MOT_DE_PASSE` = un mot de passe long, **à conserver précieusement** (sans lui, la sauvegarde est illisible).
3. Onglet **Actions** → « Sauvegarde de la base » → *Run workflow* pour tester.

### Restaurer

1. Télécharger le fichier `sauvegarde-AAAA-MM-JJ.dump.enc` (onglet Actions → exécution → Artifacts).
2. Déchiffrer : `openssl enc -d -aes-256-cbc -pbkdf2 -in sauvegarde-….dump.enc -out base.dump -pass pass:MOT_DE_PASSE`
3. Restaurer dans le projet (ou dans un nouveau projet Supabase) :
   `pg_restore --clean --if-exists --no-owner -d "URI_DE_LA_BASE" base.dump`
4. En cas de nouveau projet, mettre à jour l'adresse et la clé dans `app/js/config.js`.

Ces étapes demandent un ordinateur ; Claude peut les exécuter pour vous à partir du fichier.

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
