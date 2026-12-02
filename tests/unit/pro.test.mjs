import { test } from 'node:test';
import assert from 'node:assert/strict';
import { estimate, frenchHolidays, isNight, isWeekendOrHoliday } from '../../app/js/lib/pricing.js';
import { facturxXml, splitAddress } from '../../app/js/lib/facturx.js';

const grid = { base_fare: 5, per_km: 1.8, per_min: 0.4, minimum_fare: 15, night_pct: 20, weekend_pct: 10, extra_passenger: 5, luggage_fee: 2 };
test('grille : jour de semaine, 20 km, 25 min', () => {
  const r = estimate(grid, { km: 20, minutes: 25, at: '2026-12-02T10:00:00+01:00' }); // mercredi 10 h
  assert.equal(r.total, 5 + 36 + 10);
});
test('grille : tarif minimum appliqué', () => {
  assert.equal(estimate(grid, { km: 2, minutes: 5, at: '2026-12-02T10:00:00+01:00' }).total, 15);
});
test('grille : majoration de nuit (heure de Paris, quel que soit le fuseau du téléphone)', () => {
  const r = estimate(grid, { km: 20, minutes: 25, at: '2026-12-02T22:30:00Z' }); // 23 h 30 à Paris
  assert.equal(r.total, 61.2);
  assert.ok(isNight('2026-12-02T05:30:00+01:00') && !isNight('2026-12-02T06:00:00+01:00'));
});
test('grille : week-end + nuit cumulés, passagers et bagages', () => {
  const r = estimate(grid, { km: 10, minutes: 10, at: '2026-12-05T23:00:00+01:00', passengers: 6, luggage: 4 }); // samedi 23 h
  // 5 + 18 + 4 + 10 (2 passagers) + 4 (2 bagages) = 41 ; +30 % = 53,30
  assert.equal(r.total, 53.3);
});
test('jours fériés français (Pâques mobile)', () => {
  const h = frenchHolidays(2027);
  assert.ok(h.has('2027-03-29') && h.has('2027-05-06') && h.has('2027-05-17') && h.has('2027-07-14')); // lundi de Pâques, Ascension, Pentecôte
  assert.ok(isWeekendOrHoliday('2027-05-06T12:00:00+02:00') && !isWeekendOrHoliday('2027-05-05T12:00:00+02:00'));
});
test('adresse client découpée pour la facture électronique', () => {
  assert.deepEqual(splitAddress('12 rue de la Paix, 13001 Marseille'), { address: '12 rue de la Paix', postal_code: '13001', city: 'Marseille' });
});
test('Factur-X : facture brouillon refusée', () => {
  assert.throws(() => facturxXml({ status: 'draft' }, []), /émise/);
});
