// Suivi des erreurs : aucune donnée personnelle ne doit pouvoir partir (toutes les données ci-dessous sont fictives).
import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.location = { origin: 'https://site', pathname: '/', hostname: 'site' }; // lu par config.js
const { nettoyer, aSignaler, construire } = await import('../../app/js/lib/erreurs.js');

const err = (name, message) => Object.assign(new Error(message), { name });
const ID = '3f2b8c1e-9a47-4d21-b6f0-5c8e7a913d42';
const PIEGES = ['Dupontel', 'lea.dupontel@exemple.fr', '06 12 34 56 78', '+33612345678', ID, 'eyJhbGciOiJIUzI1NiJ9.abc.def', 'AB-123-CD', '12 rue des Lilas'];

test('les noms du code sont gardés, les valeurs sont masquées', () => {
  assert.equal(nettoyer('TypeError', "Cannot read properties of undefined (reading 'first_name')"), "Cannot read properties of undefined (reading 'first_name')");
  assert.equal(nettoyer('TypeError', "undefined is not an object (evaluating 'state.profile.role')"), "undefined is not an object (evaluating 'state.profile.role')");
  assert.equal(nettoyer('ReferenceError', 'courses is not defined'), 'courses is not defined');
});
test('une valeur citée dans un message du navigateur ne part jamais', () => {
  for (const p of PIEGES) for (const m of [`Unexpected token 'D', "${p}" is not valid JSON`, `Cannot create property 'a' on string '${p}'`, `Cannot use 'in' operator to search for 'x' in ${p}`, `Unexpected identifier '${p}'`, `Unexpected token in "${p} et la suite jamais refermée`]) {
    assert.ok(!nettoyer('TypeError', m).includes(p), m + ' → ' + nettoyer('TypeError', m));
  }
  for (const p of PIEGES.slice(1, 6)) assert.ok(!nettoyer('TypeError', `échec pour ${p} ici`).includes(p), p);
});
test('les autres messages sont masqués, sauf les libellés techniques de la base', () => {
  assert.equal(nettoyer('Error', 'Course de Léa Dupontel refusée'), '(message masqué)');
  assert.equal(nettoyer('Error', `invalid input syntax for type uuid: "${PIEGES[0]}"`), 'invalid input syntax for type uuid');
  assert.equal(nettoyer('Error', 'duplicate key value violates unique constraint "profiles_email_key" Key (email)=(lea.dupontel@exemple.fr)'), 'violates unique constraint "profiles_email_key"');
});
test('les situations normales ne sont pas signalées', () => {
  for (const m of ['Pas de connexion Internet', 'E-mail ou mot de passe incorrect', 'Connexion requise', 'Conversation introuvable']) assert.equal(aSignaler(err('Error', m), true), false, m);
  assert.equal(aSignaler(err('TypeError', 'Failed to fetch'), true), false);
  assert.equal(aSignaler(err('AbortError', 'x'), true), false);
  assert.equal(aSignaler(err('Error', 'Indiquez le prix de la course')), false); // saisie incomplète
  assert.equal(aSignaler(err('TypeError', 'x is not a function')), true);
  assert.equal(aSignaler(err('Error', 'permission denied for table bookings')), true);
});
test('l\'envoi est reconstruit : tout champ non prévu est écarté', () => {
  const poison = PIEGES.join(' | ');
  const evt = {
    event_id: 'a'.repeat(32), timestamp: 1, release: 'mon-chauffeur@1', environment: 'test', sdk: { version: '11', poison },
    user: { email: poison }, request: { url: 'https://x/#access_token=' + poison, cookies: poison }, breadcrumbs: [{ message: poison }],
    extra: { poison }, contexts: { poison }, tags: { poison }, message: poison, server_name: poison, champ_futur: poison,
    exception: { values: [{ type: 'TypeError', value: `x "${poison}"`, module: poison, stacktrace: { frames: [
      { filename: 'https://site/app/js/app.js?x=' + PIEGES[0], function: 'render', lineno: 3, colno: 4, vars: { poison }, context_line: poison },
      { filename: 'chrome-extension://abc/inject.js', function: 'espion', lineno: 1, colno: 1 }] } }] },
  };
  const r = construire(evt, { base: 'https://site/app/', modele: '/chauffeur/client/:id', agent: 'Navigateur' });
  const txt = JSON.stringify(r);
  for (const p of PIEGES) assert.ok(!txt.includes(p), p);
  assert.deepEqual(r.exception.values[0].stacktrace.frames.map((f) => [f.filename, f.function, f.lineno]), [['app:///js/app.js', 'render', 3]]);
  assert.equal(r.transaction, '/chauffeur/client/:id');
  assert.equal(r.sdk.settings.infer_ip, 'never');
});
test('une erreur venant seulement d\'une extension du navigateur est ignorée', () => {
  assert.equal(construire({ exception: { values: [{ type: 'TypeError', value: 'x', stacktrace: { frames: [{ filename: 'chrome-extension://abc/i.js' }] } }] } }, { base: 'https://site/', modele: '/', agent: '' }), null);
});
