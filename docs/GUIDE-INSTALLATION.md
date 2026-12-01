# Guide d'installation (aucun frais)

Trois opérations sont à faire une seule fois par le propriétaire du projet, car elles nécessitent ses comptes
personnels (Supabase et GitHub). Tout le reste est automatique.

## 1. Créer la base de données (Supabase) — 2 minutes

1. Ouvrir l'éditeur SQL du projet : https://supabase.com/dashboard/project/afzhwaezrxfiyqbevzqz/sql/new
2. Coller **tout** le contenu du fichier `supabase/INSTALLATION_COMPLETE.sql`, puis cliquer sur **Run**.
3. Résultat attendu : « Success. No rows returned ». À n'exécuter qu'**une seule fois**.

## 2. Réglages de connexion (Supabase) — 1 minute

1. https://supabase.com/dashboard/project/afzhwaezrxfiyqbevzqz/auth/providers → **Email** → désactiver
   **Confirm email** → Save.
   *Pourquoi :* l'offre gratuite n'envoie que quelques e-mails par heure ; avec la confirmation activée,
   des clients ne pourraient pas finir leur inscription. Contrepartie : l'adresse e-mail n'est pas vérifiée.
2. https://supabase.com/dashboard/project/afzhwaezrxfiyqbevzqz/auth/url-configuration →
   **Site URL** : `https://willnvest.github.io/mon-chauffeur/` → Save (nécessaire pour les liens « mot de passe oublié »).

## 3. Publier l'application (GitHub) — 2 minutes

1. Créer un dépôt **public** nommé `mon-chauffeur` : https://github.com/new (ne rien cocher d'autre).
2. Le code y est envoyé (par Claude, ou en déposant les fichiers du projet).
3. https://github.com/Willnvest/mon-chauffeur/settings/pages → **Source** : « GitHub Actions ».
4. L'application est en ligne à l'adresse : **https://willnvest.github.io/mon-chauffeur/**

Chaque modification envoyée sur le dépôt est publiée automatiquement en 1 à 2 minutes.

## Installer l'application sur un téléphone

- **Android (Chrome)** : ouvrir l'adresse → menu ⋮ → **Installer l'application**.
- **iPhone (Safari)** : ouvrir l'adresse → bouton Partager → **Sur l'écran d'accueil**.
- **Fichier APK Android (facultatif, gratuit)** : https://www.pwabuilder.com → coller l'adresse de l'application →
  *Package for stores* → *Android* → *Download*. L'APK obtenu s'installe directement et reçoit les mises à jour
  automatiquement (il affiche le site publié).

Les clients n'ont **rien à installer** : en scannant le QR code avec l'appareil photo, l'application s'ouvre dans le
navigateur ; ils peuvent ensuite l'ajouter à leur écran d'accueil.

## Stores officiels (facultatif, payant — non engagé)

| Store | Frais | Remarque |
|---|---|---|
| Google Play | 25 $ une seule fois | L'APK de PWABuilder peut y être publié (compte développeur requis) |
| App Store (Apple) | 99 $ / an | Nécessite un Mac ou un service de compilation ; Apple peut refuser une application qui n'est qu'un site |

Aucun de ces frais n'est nécessaire pour utiliser l'application.

## Optionnel : sauvegarde automatique chaque nuit

Voir `docs/SAUVEGARDE-ET-MISES-A-JOUR.md`.

## Notifications push (application fermée)

1. SQL Editor : exécuter `supabase/migrations/20261202000006_notifications_push.sql`.
2. Edge Functions › Deploy a new function › Via Editor : nom **notifications**, coller `supabase/functions/notifications/index.ts`, Deploy.
3. Dans la fiche de la fonction : désactiver la vérification JWT (la fonction ne détient aucun secret ; la base lui transmet tout).
4. Ouvrir l'application avec le compte administrateur principal : les clés de signature sont créées automatiquement sur son téléphone.
5. Chaque utilisateur : Plus › Notifications. Sur iPhone, ajouter d'abord l'application à l'écran d'accueil.
