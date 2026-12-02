// Génère des factures électroniques de test (TVA B2B, franchise, avoir) pour relecture indépendante
import { createRequire } from 'module'; import { writeFileSync } from 'fs';
import { facturxXml, facturxPdf } from '../../app/js/lib/facturx.js';
import { invoicePdf } from '../../app/js/lib/pdf.js';
const require = createRequire('/opt/npm-tools/node_modules/'); const PDFLib = require('pdf-lib');
const seller = { legal_name: 'KB Transport SASU', siren: '123456789', siret: '12345678900012', vat_number: 'FR32123456789', address_line: '1 av. de France', postal_code: '13015', city: 'Marseille', email: 'kb@exemple.fr' };
const base = { status: 'issued', kind: 'invoice', issue_date: '2026-12-02', service_date: '2026-12-01', client_name: 'Société Événements & Co', client_is_business: true, client_siren: '987654321', client_address: '5 rue Paradis, 13001 Marseille', client_email: 'compta@evt.fr', payment_terms: 'Paiement à 30 jours', seller };
const cases = {
  tva: [{ ...base, number: 'F-2026-0007', vat_regime: 'tva' }, [{ description: 'Transfert gare → aéroport <VIP>', quantity: 1, unit_price_ht: 72.73, vat_rate: 10 }, { description: 'Attente 30 min', quantity: 2, unit_price_ht: 10, vat_rate: 10 }]],
  franchise: [{ ...base, number: 'F-2026-0008', vat_regime: 'franchise', client_is_business: false, client_siren: null, client_address: null }, [{ description: 'Course Marseille → Aix', quantity: 1, unit_price_ht: 75, vat_rate: 10 }]],
  avoir: [{ ...base, number: 'A-2026-0001', kind: 'credit_note', vat_regime: 'tva' }, [{ description: 'Annulation', quantity: -1, unit_price_ht: 72.73, vat_rate: 10 }], { number: 'F-2026-0007' }],
};
for (const [k, [inv, lines, original]] of Object.entries(cases)) {
  const xml = facturxXml(inv, lines, { original });
  writeFileSync(`/tmp/fx-${k}.xml`, xml);
  writeFileSync(`/tmp/fx-${k}.pdf`, await facturxPdf(PDFLib, await invoicePdf(PDFLib, inv, lines, { original }), xml, inv));
}
console.log('ok');
