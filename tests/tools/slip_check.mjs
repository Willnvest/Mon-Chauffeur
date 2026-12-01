// Génère un bon de réservation PDF pour vérification indépendante (pypdf)
import { createRequire } from 'module'; import { writeFileSync } from 'fs';
import { slipPdf, slipMissing } from '../../app/js/lib/slip.js';
const require = createRequire('/opt/npm-tools/node_modules/'); const PDFLib = require('pdf-lib');
const b = { id: 'abcd1234-0000', client_name: 'Léa Martin', client_phone: '0600000002', created_at: '2026-12-01T17:32:00Z', pickup_at: '2026-12-01T18:00:00Z', pickup_address: '1 traverse du Pensionnat, 13015 Marseille', dropoff_address: '50 rue Condorcet', passengers: 1, luggage: 0, price: 35 };
const legal = { legal_name: 'KB Transport', legal_form: 'SASU', address_line: '1 av. de France', postal_code: '13015', city: 'Marseille', evtc_number: 'EVTC013000123', siret: '12345678901234', vtc_card_number: 'VTC-13-0001' };
const profile = { first_name: 'Karim', last_name: 'B', phone: '0600000001', email: 'k@test.fr' };
if (slipMissing(b, legal, profile).length) throw new Error('mentions manquantes');
if (slipMissing({ ...b, client_phone: null }, { ...legal, evtc_number: null }, profile).length !== 2) throw new Error('contrôle des manques');
writeFileSync('/tmp/bon.pdf', await slipPdf(PDFLib, b, legal, profile, { vehicle_brand: 'Tesla', vehicle_model: 'Model 3', vehicle_plate: 'AB-123-CD' }));
console.log('ok');
