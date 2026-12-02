import { test } from 'node:test';
import assert from 'node:assert/strict';
// Heure proposée dans le formulaire de réservation (même calcul que l'application)
const propose = (t) => new Date(Math.ceil((t + 30 * 60000) / 300000) * 300000);
test('réservation : heure proposée toujours dans le futur, y compris en fin d\'heure', () => {
  for (const hm of ['10:28', '10:29', '10:30', '10:31', '23:45', '00:00']) {
    const t = new Date(`2026-12-02T${hm}:30`).getTime();
    const p = propose(t);
    assert.ok(p.getTime() > t + 29 * 60000, hm + ' → ' + p.toTimeString());
    assert.equal(p.getMinutes() % 5, 0);
  }
});
