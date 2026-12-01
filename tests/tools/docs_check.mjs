// Génère une facture PDF et un fichier Excel pour vérification indépendante (Python).
import { createRequire } from 'module';
import { writeFileSync } from 'fs';
import { invoicePdf } from '../../app/js/lib/pdf.js';
import { xlsx } from '../../app/js/lib/xlsx.js';
const require = createRequire('/opt/npm-tools/node_modules/');
const PDFLib = require('pdf-lib'); const JSZip = require('jszip');
const inv = { kind: 'invoice', status: 'issued', number: 'F-2026-0001', issue_date: '2026-12-01', service_date: '2026-11-30',
  client_name: 'Léa Martin', client_address: '5 rue de l’Été\n75011 Paris', client_is_business: true, client_siren: '123456789',
  pickup_address: '12 rue de Rivoli, Paris 4e', dropoff_address: 'Gare de Lyon, Paris 12e', vat_regime: 'assujetti',
  payment_terms: 'à réception', paid_at: '2026-12-01', payment_method: 'carte',
  seller: { legal_name: 'KB Transport', legal_form: 'SASU', address_line: '1 av. de France', postal_code: '75013', city: 'Paris', siret: '12345678901234', vat_number: 'FR00123456789', evtc_number: 'EVTC075000001', phone: '06 00 00 00 01', email: 'karim@test.fr' } };
const lines = Array.from({ length: 40 }, (_, i) => ({ description: i ? `Attente ${i} — supplément` : 'Course Rivoli → Gare de Lyon, 1 234,50 km fictifs', quantity: 1, unit_price_ht: 1234.5 + i, vat_rate: 10 }));
writeFileSync('/tmp/facture.pdf', await invoicePdf(PDFLib, inv, lines));
writeFileSync('/tmp/export.xlsx', await xlsx(JSZip, [{ name: 'Factures', rows: [['N°', 'Date', 'Client', 'TTC'], ['F-2026-0001', { v: '2026-12-01', fmt: 'date' }, 'Léa <Martin> & co', { v: 46, fmt: 'eur' }], ['F-2026-0002', { v: '2026-12-02', fmt: 'date' }, 'Tom', { v: -46.5, fmt: 'eur' }]] }, { name: 'Résumé/2026', rows: [['Total'], [12.5]] }], 'nodebuffer'));
console.log('ok');
