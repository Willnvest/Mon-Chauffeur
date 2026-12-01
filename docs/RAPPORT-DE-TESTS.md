# Rapport de tests et état d'avancement — version 1.0.0 (1er décembre 2026)

## Résultats

| Batterie | Ce qui est testé | Résultat |
|---|---|---|
| Base de données (PostgreSQL 16, émulation de l'authentification Supabase) | Inscription, rôles, droits d'accès entre utilisateurs (RLS), ajout par QR, réservations et transitions de statut, messagerie, finances, numérotation et inaltérabilité des factures, avoirs, journal, suppression de compte | **89 / 89** |
| Tests unitaires (Node) | Calculs de factures (TVA, arrondis, avoirs), contrôles avant émission, mentions légales, finances (CA, bénéfice, heures), calendrier | **14 / 14** |
| QR codes | 7 contenus (1 à 213 octets, accents, €) générés puis relus par un décodeur indépendant (OpenCV) | **7 / 7** |
| Documents | Facture PDF de 3 pages et fichier Excel relus par pypdf et openpyxl (mentions, montants, dates, caractères spéciaux) | **10 / 10** |
| Interface de bout en bout (Chromium, écran 390×844, tactile) | Parcours complet chauffeur et client : connexion, statut, accepter/démarrer/terminer une course, facture → PDF → paiement → avoir, export Excel, planning jour/semaine/mois, créneaux, messagerie, finances, dépenses, QR code, sauvegarde, inscription depuis un QR code, réservation, interdictions d'accès, absence d'erreur JavaScript | **34 / 34** |

Relancer : `tests/run-all.sh`. Captures d'écran des tests : `/tmp/ui-shots` après exécution.

## Fonctionnalités

| Fonctionnalité | Développée | Testée | Validée en conditions réelles |
|---|---|---|---|
| Comptes client / chauffeur, connexion, mot de passe oublié | ✅ | ✅ | ⏳ après installation |
| Profil chauffeur, véhicule, photos, infos réglementaires | ✅ | ✅ (base) / partiel (interface) | ⏳ |
| Carte de visite + QR code (affichage, PNG imprimable, partage) | ✅ | ✅ | ⏳ |
| Scan du QR → page chauffeur → inscription → ajout automatique | ✅ | ✅ | ⏳ |
| Scan dans l'application (Android : appareil photo intégré ; iPhone : appareil photo du téléphone) | ✅ | partiel | ⏳ |
| Liste des chauffeurs, favoris, suppression d'un chauffeur | ✅ | ✅ | ⏳ |
| Statuts En ligne / Occupé / Hors ligne (manuel + automatique pendant une course) | ✅ | ✅ | ⏳ |
| Réservation (départ, arrivée, date, passagers, bagages, infos) + acceptation avec prix / refus / annulation | ✅ | ✅ | ⏳ |
| Planning jour / semaine / mois, disponibilités récurrentes visibles par les clients | ✅ | ✅ | ⏳ |
| Messagerie temps réel, réponses rapides, accusé « Lu » | ✅ | ✅ (interface + règles) | ⏳ temps réel à valider |
| Notifications (application ouverte ou en arrière-plan) | ✅ | partiel | ⏳ |
| Gestion clients : liste, fiche, historique, note privée, favoris | ✅ | ✅ | ⏳ |
| Finances : CA jour/semaine/mois/année, courses, heures, durée moyenne, dépenses, bénéfice, graphique, export Excel | ✅ | ✅ | ⏳ |
| Facturation : brouillon, numérotation continue, PDF, Excel, envoi (partage/e-mail), paiement, avoirs, historique | ✅ | ✅ | ⏳ |
| Sauvegarde personnelle (JSON) + sauvegarde nocturne chiffrée + maintien en activité | ✅ | ✅ (export) / workflows non exécutés | ⏳ |
| Installation Android / iPhone, mises à jour automatiques | ✅ | ⏳ | ⏳ |

## Limites connues (honnêtes)

1. **Validation en conditions réelles à faire.** Ce poste de développement n'a pas accès à Internet : l'application
   n'a pas encore été exécutée contre le vrai serveur Supabase. Les règles de la base sont testées sur PostgreSQL, et
   l'interface sur un faux serveur en mémoire. Un essai réel (un compte chauffeur + un compte client sur deux téléphones)
   est nécessaire juste après l'installation ; de petites corrections sont possibles.
2. **Notifications application fermée** : non incluses. Les notifications arrivent quand l'application est ouverte
   ou en arrière-plan. Les notifications « push » téléphone verrouillé demandent un serveur d'envoi (possible
   gratuitement avec les Edge Functions Supabase) : prochaine étape.
3. **Carte « chauffeurs autour de moi »** (écran 1 des maquettes) : remplacée par la liste des chauffeurs du client avec leur
   statut en direct. Une carte gratuite (OpenStreetMap) avec position partagée est une évolution possible.
4. **Avis et notes** (★ des maquettes) : non inclus — à prévoir avec des règles anti-abus.
5. **Prix** : fixé par le chauffeur au moment d'accepter (pas d'estimation automatique, qui nécessiterait un calcul
   d'itinéraire).
6. **E-mails** : offre gratuite limitée à quelques e-mails par heure (mot de passe oublié). La confirmation d'adresse
   est désactivée pour cette raison.
7. **Facturation** : conforme aux mentions obligatoires connues (numérotation continue, inaltérabilité, avoirs, mentions
   TVA / art. 293 B, pénalités B2B, SIREN client). La réforme de la facturation électronique (réception obligatoire
   depuis septembre 2026, émission en 2027 pour les micro-entreprises) impose de passer par une plateforme agréée : à
   faire vérifier par un comptable avant usage professionnel.
8. **Projet Supabase gratuit** : 500 Mo de base, 1 Go de photos ; pause après 7 jours sans activité (évitée par le
   workflow `keepalive.yml`).
9. **iPhone** : installation par Safari (écran d'accueil). Publication App Store non faite (99 $/an).
10. **Conditions Uber** : démarcher des passagers Uber peut contrevenir au contrat partenaire du chauffeur ; à vérifier
    par chaque chauffeur.
