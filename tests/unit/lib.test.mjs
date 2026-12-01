import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeTotals, htFromTtc, validateForIssue, legalMentions, toCsv, invoiceHtml } from '../../app/js/lib/invoice.js';
import { summarize, onlineHoursFromLog, series } from '../../app/js/lib/finance.js';
import { monthGrid, startOfWeek, isoDate, relativeDay, escapeHtml, initials } from '../../app/js/lib/format.js';
import { qrMatrix } from '../../app/js/lib/qr.js';

test('totaux franchise : TVA ignorée', () => {
  const t = computeTotals([{ quantity: 1, unit_price_ht: 14, vat_rate: 10 }], 'franchise');
  assert.deepEqual([t.ht, t.vat, t.ttc], [14, 0, 14]);
});
test('totaux TVA 10 % et arrondi par ligne', () => {
  const t = computeTotals([{ quantity: 2, unit_price_ht: 50, vat_rate: 10 }, { quantity: 3, unit_price_ht: 0.335, vat_rate: 10 }], 'tva');
  // ligne 2 : 3 × 0,335 = 1,005 → 1,01 HT ; TVA 0,10
  assert.equal(t.ht, 101.01); assert.equal(t.vat, 10.1); assert.equal(t.ttc, 111.11);
  assert.deepEqual(t.byRate, { 10: 10.1 });
});
test('avoir : totaux négatifs', () => {
  const t = computeTotals([{ quantity: -1, unit_price_ht: 14, vat_rate: 0 }], 'franchise');
  assert.equal(t.ttc, -14);
});
test('TTC → HT', () => { assert.equal(htFromTtc(55, 10), 50); });
test('contrôle avant émission', () => {
  const errs = validateForIssue({ client_name: '', client_is_business: true, vat_regime: 'tva' }, [], {});
  assert.ok(errs.length >= 5);
  const ok = validateForIssue({ client_name: 'Léa', vat_regime: 'franchise' }, [{ description: 'Course', quantity: 1, unit_price_ht: 10 }],
    { legal_name: 'Karim B EI', siret: '12345678900012', address_line: '1 rue', postal_code: '75001', city: 'Paris' });
  assert.deepEqual(ok, []);
});
test('mentions légales', () => {
  assert.ok(legalMentions({ vat_regime: 'franchise' }).some((m) => m.includes('293 B')));
  assert.ok(legalMentions({ vat_regime: 'tva', client_is_business: true }).some((m) => m.includes('40 €')));
});
test('facture HTML : échappement et brouillon', () => {
  const html = invoiceHtml({ client_name: '<script>x</script>', vat_regime: 'franchise', status: 'draft' }, [{ description: 'A&B', quantity: 1, unit_price_ht: 5 }], { seller: {} });
  assert.ok(!html.includes('<script>x'));
  assert.ok(html.includes('BROUILLON'));
  assert.ok(html.includes('A&amp;B'));
});
test('CSV Excel : BOM, séparateur ; et décimales', () => {
  const csv = toCsv([{ a: 'x;y', b: 12.5 }], [{ label: 'A', value: 'a' }, { label: 'B', value: 'b' }]);
  assert.ok(csv.startsWith('﻿'));
  assert.ok(csv.includes('"x;y";12,5'));
});

const D = (s) => new Date(s);
test('finances : CA, dépenses, bénéfice, heures', () => {
  const data = {
    bookings: [
      { status: 'completed', price: 30, started_at: '2026-12-01T10:00:00', completed_at: '2026-12-01T10:30:00' },
      { status: 'completed', price: 20, started_at: '2026-12-01T12:00:00', completed_at: '2026-12-01T12:20:00' },
      { status: 'cancelled', price: 99, completed_at: '2026-12-01T13:00:00' },
      { status: 'completed', price: 50, started_at: '2026-11-30T10:00:00', completed_at: '2026-11-30T11:00:00' },
    ],
    revenues: [{ earned_on: '2026-12-01', amount_ttc: 100, rides_count: 4, hours: 2 }],
    expenses: [{ spent_on: '2026-12-01', category: 'carburant', amount_ttc: 40 }, { spent_on: '2026-11-01', category: 'autre', amount_ttc: 999 }],
    statusLog: [
      { status: 'online', changed_at: '2026-12-01T09:00:00' },
      { status: 'busy', changed_at: '2026-12-01T10:00:00' },
      { status: 'offline', changed_at: '2026-12-01T13:00:00' },
    ],
  };
  const s = summarize(data, D('2026-12-01T00:00:00'), D('2026-12-02T00:00:00'), D('2026-12-02T00:00:00'));
  assert.equal(s.revenueApp, 50); assert.equal(s.revenueOther, 100); assert.equal(s.revenueTotal, 150);
  assert.equal(s.expenses, 40); assert.equal(s.profit, 110); assert.equal(s.rides, 6);
  assert.equal(s.onlineHours, 6); // 4 h en ligne/occupé + 2 h déclarées
  assert.equal(s.avgRideMinutes, 25);
  assert.deepEqual(s.expensesByCategory, { carburant: 40 });
});
test('heures en ligne : statut encore actif borné à maintenant', () => {
  const h = onlineHoursFromLog([{ status: 'online', changed_at: '2026-12-01T08:00:00' }], D('2026-12-01T00:00:00'), D('2026-12-02T00:00:00'), D('2026-12-01T10:30:00'));
  assert.equal(h, 2.5);
});
test('série mensuelle', () => {
  const s = series({ bookings: [], revenues: [{ earned_on: '2026-11-15', amount_ttc: 10 }], expenses: [] }, D('2026-10-01T00:00:00'), D('2026-12-01T00:00:00'), 'month');
  assert.equal(s.length, 2); assert.equal(s[1].revenue, 10);
});
test('calendrier : semaine commençant le lundi', () => {
  assert.equal(isoDate(startOfWeek(D('2026-12-06T12:00:00'))), '2026-11-30'); // dimanche → lundi précédent
  const g = monthGrid(D('2026-12-15T12:00:00'));
  assert.equal(isoDate(g[0].date), '2026-11-30');
  assert.equal(g.length % 7, 0);
  assert.equal(g.filter((d) => d.inMonth).length, 31);
});
test('libellés', () => {
  assert.equal(relativeDay(D('2026-12-02T08:00:00'), D('2026-12-01T20:00:00')), 'Demain');
  assert.equal(escapeHtml('<a href="x">'), '&lt;a href=&quot;x&quot;&gt;');
  assert.equal(initials('Léa', 'Martin'), 'LM');
});
test('QR : taille selon la longueur', () => {
  assert.equal(qrMatrix('A').length, 21);
  assert.equal(qrMatrix('https://willnvest.github.io/vtc-direct/#/d/K7M2QXP').length, 33);
  assert.throws(() => qrMatrix('x'.repeat(300)));
});
