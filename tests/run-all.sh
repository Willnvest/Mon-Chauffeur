#!/usr/bin/env bash
# Lance toute la batterie de tests. Prérequis : PostgreSQL 16+ local (PGHOST/PGPORT), Node 20+, Python 3 + OpenCV/openpyxl/pypdf, Playwright.
set -uo pipefail
cd "$(dirname "$0")/.."
ok=0
echo "== 1. Base de données (sécurité, règles métier, facturation)"; tests/db/run.sh || ok=1
echo "== 2. Tests unitaires (calculs, formats, QR)";  node --test tests/unit/*.test.mjs 2>&1 | grep -E "^# (pass|fail)" || ok=1
echo "== 3. QR codes relus par un décodeur indépendant"; python3 tests/tools/qr_check.py | tail -1 || ok=1
echo "== 4. Documents PDF / Excel relus indépendamment"; node tests/tools/docs_check.mjs >/dev/null && python3 tests/tools/docs_verify.py || ok=1
echo "== 4b. Notifications push (chiffrement et signature relus indépendamment)"; python3 tests/push/webpush_verify.py | tail -1 || ok=1
echo "== 4c. Factures électroniques Factur-X (relues par lxml et pypdf)"; python3 tests/tools/facturx_verify.py | tail -1 || ok=1
echo "== 4d. Paiement Stripe (signature, prix venant de la base, parcours)"; node tests/paiement/paiement.test.mjs | tail -1 || ok=1
echo "== 5. Interface de bout en bout (navigateur, écran mobile)"; node tests/ui/run.mjs | tail -1 || ok=1
echo "== 6. Suivi des erreurs (aucune donnée personnelle envoyée)"; node tests/ui/erreurs.mjs | tail -1 || ok=1
exit $ok
