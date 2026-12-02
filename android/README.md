# Mon Chauffeur — application Android

Enveloppe native (Trusted Web Activity, moteur Chrome) de l'application web, avec en plus une **bulle flottante**
(service au premier plan + fenêtre « par-dessus les autres applications »).

- Fabriquée par `.github/workflows/android.yml` (gratuit) ; APK : `releases/latest/download/MonChauffeur.apk`.
- Signature : secrets `ANDROID_KEYSTORE_B64`, `ANDROID_KEYSTORE_PASSWORD`. Empreinte SHA-256 déclarée dans
  `https://willnvest.github.io/.well-known/assetlinks.json` (dépôt willnvest.github.io) : sans elle, une barre d'adresse s'afficherait.
- Les notifications, la connexion et toutes les fonctions sont celles de l'application web (mêmes mises à jour automatiques).
- Bulle : activée depuis l'application (Plus › Bulle flottante → `monchauffeur://bulle`), relancée à chaque ouverture si activée.
