// Suivi des erreurs dans un vrai navigateur : ce qui part, ce qui ne part jamais, refus, panne du service.
// Les envois sont interceptés. ENVOI_REEL=1 en laisse partir UN vers Sentry (environnement « test », données fictives).
import { createRequire } from 'module';
import { readFileSync, statSync } from 'fs';
import { createServer } from 'http';
import { extname, join, resolve } from 'path';
process.env.PLAYWRIGHT_BROWSERS_PATH ||= '/opt/pw-browsers';
const require = createRequire('/opt/npm-tools/node_modules/');
const { chromium } = require('playwright');

const ROOT = resolve(new URL('../../app', import.meta.url).pathname);
const PORT = 8766, URL0 = `http://localhost:${PORT}/`;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
// Bugs volontaires servis comme un fichier de l'application : sans cela le filtre les écarterait et les tests ne prouveraient rien
const BUG = `import { noterEcran, signaler } from './lib/erreurs.js';
export const planter = (m, t) => signaler(new window[t](m), { certaine: true });
export const pieger = (p) => { noterEcran('/chauffeur/client/:id'); try { JSON.parse(p.join(' ')); } catch (e) { Object.assign(e, { client: p, details: p.join() }); return signaler(e, { certaine: true }); } };
export const tarder = () => setTimeout(function plantage() { null.prenom; }, 10);`;
const server = createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p.endsWith('/')) p += 'index.html';
  if (p === '/vendor/supabase.js') { res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end('window.supabase = {};'); }
  if (p === '/js/bug-test.js') { res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end(BUG); }
  try { const f = join(ROOT, p); statSync(f); res.writeHead(200, { 'content-type': TYPES[extname(f)] || 'application/octet-stream' }); res.end(readFileSync(f)); }
  catch { res.writeHead(404); res.end(); }
}).listen(PORT);

const DSN = /const DSN = '([^']+)'/.exec(readFileSync(join(ROOT, 'js/lib/erreurs.js'), 'utf8'))[1];
const HOTE = new URL(DSN).hostname;
const PIEGES = ['Dupontel', 'lea.dupontel@exemple.fr', 'karim@test.fr', 'Karim', 'Benali', '06 12 34 56 78', '3f2b8c1e-9a47-4d21-b6f0-5c8e7a913d42', 'eyJjeton', 'motdepasse'];
let ko = 0, n = 0;
const expect = (c, m) => { if (!c) throw new Error(m); };
const browser = await chromium.launch();

async function ouvrir({ actif = true, reseau = 'ok' } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'fr-FR', serviceWorkers: 'block' });
  const envois = [], console_ = [], bibliotheque = [];
  await ctx.route((u) => u.hostname !== 'localhost', (r) => {
    if (r.request().url().includes(HOTE)) envois.push({ url: r.request().url(), corps: r.request().postData() || '', entetes: r.request().headers() });
    if (reseau === 'reel' && r.request().url().includes(HOTE)) return r.continue();
    return reseau === 'panne' ? r.abort() : r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, body: '{}' });
  });
  await ctx.addInitScript({ content: readFileSync(new URL('./mock-backend.js', import.meta.url), 'utf8') });
  if (actif) await ctx.addInitScript(`window.__VTC_ERREURS__ = { dsn: ${JSON.stringify(DSN)}, environment: 'test' }`);
  const page = await ctx.newPage();
  page.on('console', (m) => console_.push(m.text()));
  page.on('request', (r) => { if (r.url().includes('vendor/erreurs')) bibliotheque.push(r.url()); });
  await page.goto(URL0); await page.waitForSelector('.screen');
  const aller = async (h) => { await page.evaluate((x) => { location.hash = x; }, h); await page.waitForTimeout(250); };
  // l'erreur est levée par un script servi par l'application, comme un vrai bug
  const planter = async (msg, type = 'TypeError') => {
    await page.evaluate(async ([m, t]) => { await (await import('./js/bug-test.js')).planter(m, t); }, [msg, type]);
    await page.waitForTimeout(500);
  };
  return { ctx, page, envois, console_, bibliotheque, aller, planter };
}
const connecter = async (page) => {
  await page.evaluate(() => { location.hash = '/connexion'; }); await page.fill('[name=email]', 'karim@test.fr'); await page.fill('[name=password]', 'motdepasse');
  await page.click('button[type=submit]'); await page.waitForSelector('text=Bonjour Karim');
};
const t = async (nom, opts, fn) => {
  n++; const a = await ouvrir(opts);
  try { await fn(a); console.log('OK   ', nom); } catch (e) { ko++; console.log('ÉCHEC', nom, '—', e.message); }
  await a.ctx.close();
};

await t('sans erreur : rien n\'est envoyé et la bibliothèque n\'est pas téléchargée', {}, async ({ page, envois, bibliotheque }) => {
  await connecter(page); expect(!envois.length && !bibliotheque.length, `${envois.length} envoi(s)`);
});
await t('hors du site publié, le suivi est éteint', { actif: false }, async ({ planter, envois }) => { await planter('x is not a function'); expect(!envois.length, 'envoi inattendu'); });
await t('un bug dans un écran est signalé, sans aucune donnée personnelle', {}, async ({ page, envois, aller, console_ }) => {
  await connecter(page);
  await page.evaluate((p) => { // données piégées partout où une bibliothèque de suivi pourrait regarder
    document.cookie = 'piege=' + p[0]; document.title = p.join(' '); localStorage.setItem('piege', p.join()); console.error(p.join());
  }, PIEGES);
  await page.evaluate(() => { location.hash = '/d/DUPONTEL?lea.dupontel@exemple.fr=06 12 34 56 78'; }); await page.waitForTimeout(400);
  envois.length = 0;
  await page.evaluate(async (p) => (await import('./js/bug-test.js')).pieger(p), PIEGES);
  await page.waitForTimeout(800);
  expect(envois.length === 1, `${envois.length} envoi(s) au lieu de 1 ${console_.filter((c) => /Security|Refused/.test(c))}`);
  const tout = JSON.stringify(envois);
  for (const p of PIEGES) expect(!tout.includes(p), `donnée envoyée : ${p}`);
  expect(!/access_token|localhost:\d+\/#|cookie/i.test(envois[0].corps), 'adresse ou cookie envoyé');
  const evt = JSON.parse(envois[0].corps.split('\n').filter(Boolean).pop());
  expect(evt.transaction === '/chauffeur/client/:id', 'écran : ' + evt.transaction);
  expect(/^mon-chauffeur@\d/.test(evt.release), 'version : ' + evt.release);
  expect(evt.exception.values[0].type === 'SyntaxError', 'type absent');
  const prevus = ['event_id', 'timestamp', 'platform', 'level', 'release', 'environment', 'transaction', 'tags', 'sdk', 'request', 'exception'];
  const autres = Object.keys(evt).filter((k) => !prevus.includes(k)); expect(!autres.length, 'champs non prévus : ' + autres);
  if (process.env.VOIR) console.log(envois[0].corps);
});
await t('erreur imprévue (hors de tout écran) : captée avec le fichier en cause', {}, async ({ page, envois }) => {
  await page.evaluate(async () => { (await import('./js/bug-test.js')).tarder(); }); await page.waitForTimeout(900);
  expect(envois.length === 1, `${envois.length} envoi(s)`);
  const f = JSON.parse(envois[0].corps.split('\n').filter(Boolean).pop()).exception.values[0].stacktrace.frames.pop();
  expect(f.filename === 'app:///js/bug-test.js' && f.function === 'plantage', JSON.stringify(f));
});
await t('écran réel en panne : message affiché à l\'utilisateur et bug signalé avec le bon écran', {}, async ({ page, envois, aller }) => {
  const vrai = readFileSync(join(ROOT, 'js/views/legal.js'), 'utf8');
  await page.route('**/js/views/legal.js', (r) => r.fulfill({ contentType: 'text/javascript', body: vrai.replace(/export function privacy\([^)]*\) \{/, '$& null.nom;') }));
  await page.reload(); await page.waitForSelector('.screen'); await aller('/confidentialite'); await page.waitForTimeout(700);
  expect(envois.length === 1, `${envois.length} envoi(s)`);
  const evt = JSON.parse(envois[0].corps.split('\n').filter(Boolean).pop());
  expect(evt.transaction === '/confidentialite' && evt.exception.values[0].stacktrace.frames.some((f) => f.filename === 'app:///js/views/legal.js'), JSON.stringify(evt));
});
await t('mauvais mot de passe : jamais signalé', {}, async ({ page, envois, aller }) => {
  await aller('/connexion'); await page.fill('[name=email]', 'karim@test.fr'); await page.fill('[name=password]', 'faux'); await page.click('button[type=submit]'); await page.waitForTimeout(500);
  expect(!envois.length, 'envoi inattendu');
});
await t('refus depuis « Confidentialité » : plus rien ne part, même après rechargement', {}, async ({ page, envois, aller, planter }) => {
  await planter('avant is not a function'); expect(envois.length === 1, 'le suivi devrait marcher avant le refus'); envois.length = 0;
  await aller('/confidentialite'); expect(await page.isChecked('[data-suivi-erreurs]'), 'réglage absent');
  await page.click('[data-suivi-erreurs]'); await planter('a is not a function'); await page.reload(); await page.waitForSelector('.screen');
  expect(!(await page.isChecked('[data-suivi-erreurs]')), 'refus oublié'); await planter('b is not a function'); expect(!envois.length, 'envoi malgré le refus');
});
await t('réglage présent dans « Mes données », refus conservé après suppression du compte', {}, async ({ page, envois, aller, planter }) => {
  await connecter(page); await page.evaluate(() => { window.__MOCK_DB__.admins.length = 0; });
  await aller('/chauffeur/sauvegarde'); await page.click('[data-suivi-erreurs]'); await planter('c is not a function'); expect(!envois.length, 'envoi malgré le refus');
  await page.click('#del'); await page.fill('#confirm', 'SUPPRIMER'); await page.click('#go'); await page.waitForSelector('text=Votre compte a été supprimé');
  expect(await page.evaluate(() => localStorage.getItem('suiviErreurs')) === 'non', 'refus non enregistré');
});
await t('même erreur répétée : un seul envoi ; cinq au plus par ouverture', {}, async ({ envois, planter }) => {
  for (let i = 0; i < 3; i++) await planter('repetee is not a function'); expect(envois.length === 1, `${envois.length} envoi(s)`);
  for (const l of 'abcdefgh') await planter(l + ' is not defined'); expect(envois.length === 5, `${envois.length} envoi(s) au lieu de 5`);
});
await t('Sentry en panne : l\'application continue de fonctionner', { reseau: 'panne' }, async ({ page, planter, envois }) => { await planter('d is not a function'); expect(envois.length >= 1, 'aucune tentative'); await connecter(page); });
await t('bibliothèque introuvable : l\'application continue de fonctionner', {}, async ({ page, planter, envois }) => {
  await page.route('**/vendor/erreurs.min.js', (r) => r.abort()); await planter('e is not a function'); await connecter(page); expect(!envois.length, 'envoi inattendu');
});
if (process.env.ENVOI_REEL) await t('envoi réel vers Sentry (données fictives)', { reseau: 'reel' }, async ({ page, envois }) => {
  const rep = page.waitForResponse((r) => r.url().includes(HOTE) && r.request().method() === 'POST');
  await page.evaluate(async (p) => { (await import('./js/bug-test.js')).pieger(p); }, PIEGES);
  const r = await rep; expect(r.status() === 200, 'réponse ' + r.status()); expect(envois.length === 1, 'envois : ' + envois.length);
});

await browser.close(); server.close();
console.log(`\nSuivi des erreurs : ${n - ko} réussis, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
