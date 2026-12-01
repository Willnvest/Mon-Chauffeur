# Relit la facture PDF et l'export Excel produits par docs_check.mjs avec des bibliothèques indépendantes.
import sys, warnings, openpyxl, pypdf
warnings.simplefilter('error')
r = pypdf.PdfReader('/tmp/facture.pdf')
txt = '\n'.join(p.extract_text() for p in r.pages)
checks = {
  'PDF : numéro': 'N° F-2026-0001' in txt,
  'PDF : SIRET vendeur': 'SIRET : 12345678901234' in txt,
  'PDF : SIREN client pro': 'SIREN : 123456789' in txt,
  'PDF : total TTC': '55 176,00' in txt.replace(' ', ' ').replace('\xa0', ' '),
  'PDF : pénalités de retard (client pro)': '40 €' in txt,
  'PDF : pagination': 'page 3/3' in txt,
  'PDF : en-tête répété page 2': 'DÉSIGNATION' in r.pages[1].extract_text(),
}
wb = openpyxl.load_workbook('/tmp/export.xlsx')
ws = wb['Factures']
checks['Excel : montant numérique'] = ws['D2'].value == 46 and ws['D3'].value == -46.5
checks['Excel : date reconnue'] = ws['B2'].value.year == 2026
checks['Excel : caractères spéciaux'] = ws['C2'].value == 'Léa <Martin> & co'
for k, v in checks.items(): print(('OK   ' if v else 'ÉCHEC'), k)
n = sum(checks.values()); print(f'Documents : {n}/{len(checks)} vérifications réussies'); sys.exit(0 if n == len(checks) else 1)
