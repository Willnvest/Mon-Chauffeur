# Rapport de tests — version 1.10.0 (2 décembre 2026)

## Résultats automatiques

| Batterie | Ce qui est testé | Résultat |
|---|---|---|
| Base de données (PostgreSQL 16, émulation Supabase sans droits par défaut) | Droits d'accès entre utilisateurs (RLS), réservations, messagerie, facturation inaltérable, administration et permissions, suspension, documents, centre de tarification, bon de réservation, notifications push, suppression de compte RGPD, anti-doublon et limites, sécurité (SOS, contacts de confiance, signalements, blocage, journal des positions), grille tarifaire, devis, fidélité, page pro, automatisations, paiement des formules (prix calculés par la base, droits accordés uniquement sur événement Stripe, rejeu sans doublon, renouvellement, résiliation) | **295 / 295** |
| Tests unitaires (Node) | Factures (TVA, arrondis, avoirs), finances, calendrier, grille tarifaire (nuit, week-end, jours fériés, minimum), Factur-X | **22 / 22** |
| QR codes (décodeur indépendant OpenCV) | 7 contenus, accents, € | **7 / 7** |
| Documents (pypdf, openpyxl) | Facture PDF multi-pages, Excel ; bon de réservation (7 mentions de l'arrêté du 6 août 2025) | **10 / 10** + bon **10 / 10** |
| Notifications push (bibliothèque « cryptography ») | Chiffrement RFC 8291 déchiffré, signature VAPID vérifiée, services non officiels refusés | **9 / 9** |
| Factur-X (lxml, pypdf) | Profil BASIC EN 16931, cohérence des totaux, TVA 10 %, franchise 293 B, avoir 381, XML intégré au PDF | **23 / 23** |
| Paiement Stripe (fonction « paiement », Stripe et base simulés) | Signature HMAC vérifiée (clé, corps, ancienneté), prix envoyé à Stripe = prix de la base, code promo, essai, adresse de retour, espace « Gérer mon abonnement », CORS | **23 / 23** |
| Interface (Chromium tactile, 390×844 et 360×740) | Parcours complets chauffeur, client et administrateur, hors connexion, installation, sécurité, outils pro, suppression de compte, abonnement et paiement, aucun débordement d'écran, aucune erreur JavaScript, aucune dépendance extérieure | **70 / 70** (×2 tailles) |

Relancer : `tests/run-all.sh` (petit écran : `VIEWPORT=360x740 node tests/ui/run.mjs`).

## Limites connues des tests automatiques

- Safari / iPhone ne peut pas être exécuté ici (Chromium uniquement) : à valider sur un vrai iPhone.
- Les envois réels (notifications Google/Apple, planificateur pg_cron de Supabase) ne sont vérifiés qu'en production.
- Le PDF Factur-X contient le XML conforme mais n'est pas certifié PDF/A-3 (polices standard non intégrées) : déposer de préférence le fichier XML seul sur la plateforme de facturation, ou faire valider le PDF par elle.

## Protocole de test sur vrais téléphones (phase 6)

Matériel : 1 Android (Chrome) et 1 iPhone (Safari, iOS 16.4 ou plus). Compte chauffeur sur l'un, compte client sur l'autre, puis inverser.

| # | Étape | Résultat attendu |
|---|---|---|
| 1 | Ouvrir le site, toucher « Installer » (Android) / Partager › Sur l'écran d'accueil (iPhone) | Icône Mon Chauffeur, ouverture plein écran sans barre d'adresse |
| 2 | Chauffeur : Plus › Notifications › Autoriser | « Notifications activées, même téléphone verrouillé » |
| 3 | Client : scanner le QR du chauffeur avec l'appareil photo, créer le compte | Chauffeur ajouté automatiquement |
| 4 | Client : Plus/Profil › Notifications › Autoriser | Idem étape 2 |
| 5 | Verrouiller le téléphone du chauffeur ; client : réserver une course | Notification « Nouvelle demande de course » sur l'écran verrouillé |
| 6 | Chauffeur : accepter avec un prix ; téléphone du client verrouillé | Notification « Votre course est confirmée » avec le prix |
| 7 | Messages dans les deux sens, application fermée | Notification avec le nom de l'expéditeur ; toucher ouvre la conversation |
| 8 | Mode avion pendant l'envoi d'un message, puis réseau rétabli | « Non envoyé » puis envoi automatique, sans doublon |
| 9 | Chauffeur : bon de réservation de la course | 7 mentions ; PDF téléchargé et partageable |
| 10 | Client : bouton SOS pendant la course (position cochée) | 112 / 17 proposés ; l'administrateur reçoit « Alerte SOS » ; SMS aux contacts de confiance prérempli |
| 11 | Administrateur : Sécurité et incidents › alerte › Afficher la position | Carte ouverte ; consultation inscrite au journal |
| 12 | Chauffeur : devis au client ; client : accepter | Demande de course créée au prix du devis |
| 13 | Course terminée → facture → PDF, Factur-X, Envoyer | Fichiers lisibles sur le téléphone |
| 14 | 1 h avant une course acceptée | Rappel reçu par le client et le chauffeur |
| 15 | Client de test : Mes données › Supprimer mon compte | Copie téléchargée, compte supprimé, chauffeur garde l'historique anonymisé |

## Résultats sur appareil réel — Android (Samsung, Chrome), 2 décembre 2026

| # | Étape | Résultat |
|---|---|---|
| 1 | Installation (icône, plein écran) | ✅ |
| 2 | Activation des notifications | ✅ |
| 5 | Notification « Nouvelle demande de course », écran verrouillé | ✅ |
| 7 | Notification de message client → chauffeur | ✅ (premier envoi de la journée perdu : délai porté à 30 s, migration 011) |
| 9 | Bon de réservation : 7 mentions, PDF | ✅ (ligne « Véhicule » vide masquée en 1.8.2) |
| 10 | SOS : secours, alerte avec position, SMS prérempli aux contacts de confiance | ✅ |
| 11 | Traitement de l'alerte par l'administrateur, consultation journalisée | ✅ |
| 12 | Devis numéroté, accepté par le client → demande de course + notification | ✅ |
| 13 | Facture : brouillon vérifié (émission non faite pour ne pas créer de fausse facture) | ✅ |
| 15 | Suppression de compte (compte jetable) | ✅ |
| — | Sauvegarde nocturne chiffrée (GitHub Actions) | ✅ première sauvegarde 345 Ko |

Corrigé pendant les tests : heure proposée dans le passé entre xx h 26 et xx h 30 (1.8.3).
Restent : iPhone (Safari), rappel 1 h avant une course (automatique), notification client (nécessite un 2e téléphone).
| — | Application Android (APK 1.0.3) : installation, plein écran sans barre d'adresse, bulle flottante (ouverture, déplacement, aimantation au bord, fermeture sur ✕) | ✅ |
