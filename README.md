# Mon Chauffeur — mise en relation directe client ↔ chauffeur VTC

Application mobile (Android + iPhone) qui permet à un chauffeur VTC de constituer et fidéliser sa propre clientèle :
le client scanne le QR code du chauffeur, crée son compte, retrouve ensuite ce chauffeur et le réserve directement.
Application **indépendante** : aucun lien, aucune marque ni API d'une plateforme de VTC.

## Architecture (100 % gratuite)

| Couche | Choix | Pourquoi |
|---|---|---|
| Application | **PWA** (HTML/CSS/JavaScript modules, sans framework ni étape de compilation) | Un seul code pour Android et iPhone, installable depuis le navigateur, mises à jour automatiques sans réinstallation, aucun frais de store |
| Hébergement | **GitHub Pages** (dépôt public) | Gratuit, HTTPS, publication automatique (`.github/workflows/publication.yml`) |
| Serveur / base | **Supabase, offre gratuite** : PostgreSQL, authentification, temps réel, stockage photos | Base persistante, sécurité au niveau des lignes (RLS), temps réel pour la messagerie |
| Documents | PDF (pdf-lib) et Excel (.xlsx via JSZip) générés **sur le téléphone** | Aucun service externe payant ; bibliothèques open source fournies dans `app/vendor/` |
| QR code | Encodeur maison (`app/js/lib/qr.js`) | Aucune dépendance ; vérifié par un décodeur indépendant (OpenCV) |

```
Téléphone (PWA)  ──HTTPS──>  Supabase  (Auth · PostgreSQL + RLS · Realtime · Storage)
   │  service worker : interface hors connexion, mises à jour
   └─ GitHub Pages : fichiers de l'application
```

**Sécurité** : la clé présente dans `app/js/config.js` est une clé *publique* (publishable). Toute la protection repose sur
les règles RLS et les déclencheurs de la base : un client ne voit que ses chauffeurs, un chauffeur que ses clients,
personne ne peut lire les données d'un autre ni contourner les règles (statuts de course, factures inaltérables…).
Ces règles sont testées (89 tests sur PostgreSQL). Les informations réglementaires du chauffeur (SIRET, carte VTC,
adresse) sont dans une table séparée, invisible des clients.

## Structure

```
app/                      application publiée
  index.html, manifest.webmanifest, sw.js, icons/, css/app.css, vendor/ (pdf-lib, JSZip)
  js/app.js               démarrage, routage, temps réel, notifications
  js/backend.js           SEUL point d'accès aux données (Supabase)
  js/ui.js                composants d'interface
  js/lib/                 calculs purs : finance, facture, format, QR, PDF, Excel
  js/views/               écrans : auth, client, driver, planning, shared (messagerie), billing, finance
supabase/migrations/      schéma versionné (jamais de suppression de données)
supabase/INSTALLATION_COMPLETE.sql   toutes les migrations en un fichier (première installation)
tests/                    db/ (PostgreSQL), unit/, ui/ (navigateur), tools/ (vérifications indépendantes)
docs/                     guide d'installation, sauvegarde et mises à jour, rapport de tests
.github/workflows/        publication, maintien en activité de la base, sauvegarde nocturne
```

## Modèle de données

`profiles` (compte, rôle figé) · `drivers` (fiche publique, statut, véhicule, code QR définitif) · `driver_private`
(infos légales) · `driver_status_log` (heures en ligne) · `contacts` (lien client↔chauffeur, favoris, notes) ·
`availability` (créneaux) · `bookings` (réservations, cycle de vie contrôlé) · `messages` · `expenses` · `revenues`
(recettes hors application) · `invoices`, `invoice_lines`, `invoice_counters`, `invoice_events` (facturation) ·
`schema_version`.

Facturation : brouillon modifiable → émission par `issue_invoice()` (numéro chronologique continu par année,
instantané des informations vendeur, totaux recalculés par le serveur) → document **inaltérable** ; correction par
avoir (`create_credit_note()`) ; journal inaltérable ; suppression d'une facture émise impossible, même pour un administrateur.

## Tests

```
tests/run-all.sh
```
Voir `docs/RAPPORT-DE-TESTS.md` pour le détail et les limites.
