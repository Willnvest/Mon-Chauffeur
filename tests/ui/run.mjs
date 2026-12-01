// Tests d'interface de bout en bout (navigateur Chromium, écran de téléphone 390×844),
// avec le faux serveur en mémoire (tests/ui/mock-backend.js).
// Usage : node tests/ui/run.mjs   (captures d'écran dans /tmp/ui-shots)
import { createRequire } from 'module';
import { readFileSync, mkdirSync, statSync } from 'fs';
import { createServer } from 'http';
import { extname, join, resolve } from 'path';
process.env.PLAYWRIGHT_BROWSERS_PATH ||= '/opt/pw-browsers';
const require = createRequire('/opt/npm-tools/node_modules/');
const { chromium } = require('playwright');

const ROOT = resolve(new URL('../../app', import.meta.url).pathname);
const SHOTS = '/tmp/ui-shots'; mkdirSync(SHOTS, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const server = createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p.endsWith('/')) p += 'index.html';
  try { const f = join(ROOT, p); statSync(f); res.writeHead(200, { 'content-type': TYPES[extname(f)] || 'application/octet-stream' }); res.end(readFileSync(f)); }
  catch { res.writeHead(404); res.end(); }
}).listen(8765);

const results = []; const errors = [];
const t = async (name, fn) => {
  try { await fn(); results.push(['OK   ', name]); }
  catch (e) {
    results.push(['ÉCHEC', name + ' — ' + e.message.split('\n')[0]]);
    const n = results.length;
    await page.screenshot({ path: `${SHOTS}/ECHEC-${n}.png` }).catch(() => {});
    console.log(`[ÉCHEC ${n}] ${page.url()}\n` + (await page.locator('body').innerText().catch(() => '')).slice(0, 400));
  }
};
const expect = (cond, msg) => { if (!cond) throw new Error(msg); };
const has = async (s) => (await text()).includes(s.toLowerCase());

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: 'fr-FR', timezoneId: 'Europe/Paris', acceptDownloads: true, hasTouch: true });
await ctx.route('https://cdn.jsdelivr.net/**', (r) => r.fulfill({ contentType: 'text/javascript', body: 'export function createClient(){ throw new Error("réseau désactivé en test"); }' }));
await ctx.addInitScript({ content: readFileSync(new URL('./mock-backend.js', import.meta.url), 'utf8') });
const page = await ctx.newPage();
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
if (process.env.DEBUG) { page.on('console', (m) => console.log('  [console]', m.type(), m.text().slice(0, 200))); await ctx.addInitScript('addEventListener("hashchange", () => console.log("hashchange", location.hash))'); }
const EXPECTED = /mot de passe incorrect/i; // erreurs volontairement provoquées par les tests
page.on('console', (m) => { if (m.type() === 'error' && !EXPECTED.test(m.text())) errors.push('console: ' + m.text()); });
const URL0 = 'http://localhost:8765/';
const go = async (hash) => { await page.evaluate((h) => { location.hash = h; }, hash); await page.waitForTimeout(250); };
const shot = (n) => page.screenshot({ path: `${SHOTS}/${n}.png`, fullPage: false });
const text = async () => (await page.locator('#app').innerText()).toLowerCase();
const toastText = async () => (await page.locator('.toast').first().innerText().catch(() => ''));

await page.goto(URL0);
await page.waitForSelector('.screen');

// ---------------- Accueil public
await t('accueil public : choix client / chauffeur', async () => {
  expect((await has('Je suis chauffeur')), 'bouton chauffeur absent'); await shot('01-accueil');
});
await t('connexion : mauvais mot de passe refusé', async () => {
  await go('/connexion'); await page.fill('[name=email]', 'karim@test.fr'); await page.fill('[name=password]', 'faux');
  await page.click('button[type=submit]'); await page.waitForTimeout(200);
  expect((await toastText()).includes('incorrect'), 'pas de message d\'erreur');
});

// ---------------- Chauffeur
await t('chauffeur : connexion et accueil', async () => {
  await page.fill('[name=password]', 'motdepasse'); await page.click('button[type=submit]');
  await page.waitForSelector('text=Bonjour Karim'); expect((await has('Nouvelles demandes')), 'demande en attente absente'); await shot('02-chauffeur-accueil');
});
await t('chauffeur : changer de statut (Occupé)', async () => {
  await page.click('[data-st=busy]'); await page.waitForTimeout(150);
  expect((await has('Vous êtes en course')), 'statut non mis à jour');
  await page.click('[data-st=online]'); await page.waitForTimeout(150);
});
await t('chauffeur : accepter une demande avec un prix', async () => {
  await page.click('text=Voir la demande et le profil'); await page.waitForSelector('#yes'); await shot('03-nouvelle-demande');
  await page.click('#yes'); await page.fill('#price', '35'); await page.click('.sheet #ok'); await page.waitForTimeout(300);
  expect((await has('Confirmée')), 'course non confirmée');
});
await t('chauffeur : démarrer puis terminer la course', async () => {
  await page.click('#start'); await page.waitForTimeout(300);
  expect((await has('En cours')), 'course non démarrée');
  await page.click('#end'); await page.click('.sheet #ok'); await page.waitForTimeout(400);
  expect((await has('Terminée')), 'course non terminée');
});
await t('facture depuis la course terminée (brouillon prérempli)', async () => {
  await page.click('#inv'); await page.waitForSelector('text=Nouvelle facture');
  expect(await page.inputValue('[name=client_name]') === 'Léa Martin', 'client non prérempli'); await shot('04-facture-brouillon');
});
await t('facture : émission, numéro et totaux (35 € TTC)', async () => {
  await page.click('#issue'); await page.waitForSelector('.sheet [data-ok]'); await page.click('.sheet [data-ok]');
  await page.waitForSelector(`text=F-${new Date().getFullYear()}-0001`);
  expect((await has('35,00')), 'total TTC incorrect'); await shot('05-facture-emise');
});
await t('facture : PDF téléchargé', async () => {
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#pdf')]);
  const path = await dl.path(); const head = readFileSync(path).subarray(0, 5).toString();
  expect(head === '%PDF-', 'fichier non PDF'); expect(dl.suggestedFilename().endsWith('.pdf'), 'nom incorrect');
});
await t('facture : marquer payée puis avoir', async () => {
  await page.click('#paid'); await page.click('.sheet button[type=submit]'); await page.waitForTimeout(250);
  expect((await has('Payée')), 'paiement non enregistré');
  await page.click('#credit'); await page.click('.sheet [data-ok]'); await page.waitForSelector('text=Avoir (brouillon)');
  await page.click('#issue'); await page.click('.sheet [data-ok]'); await page.waitForSelector(`text=AV-${new Date().getFullYear()}-0001`);
  expect((await has('-35,00')), 'avoir non négatif');
});
await t('factures : liste et export Excel', async () => {
  await go('/chauffeur/factures'); await page.waitForSelector('text=Factures & avoirs');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#xl')]);
  expect(readFileSync(await dl.path()).subarray(0, 2).toString() === 'PK', 'pas un fichier xlsx'); await shot('06-factures');
});
await t('facture libre : champs obligatoires contrôlés', async () => {
  await page.click('#new'); await page.waitForSelector('text=Nouvelle facture');
  await page.click('#issue'); await page.waitForTimeout(300);
  expect((await toastText()).includes('prix'), 'ligne sans prix acceptée');
  await page.fill('[data-k=unit_price_ht]', '100'); await page.click('#issue'); await page.waitForSelector('.sheet');
  expect((await page.locator('.sheet').innerText()).includes('Nom du client'), 'client manquant non signalé');
  await page.click('.sheet [data-close]'); await page.waitForTimeout(150);
  await page.fill('[name=client_name]', 'Société Test'); await page.fill('[data-k=unit_price_ht]', '100');
  await page.click('#save'); await page.waitForTimeout(300);
  expect((await toastText()).includes('Brouillon enregistré'), 'brouillon non enregistré');
  await page.click('#del'); await page.click('.sheet [data-ok]'); await page.waitForSelector('text=Factures & avoirs');
});
for (const [v, label] of [['jour', 'Jour'], ['semaine', 'Semaine'], ['mois', 'Mois']]) {
  await t(`planning : vue ${label}`, async () => {
    await go('/chauffeur/planning'); await page.click(`[data-view=${v}]`); await page.waitForTimeout(250);
    expect((await has('Disponibilités')), 'vue planning vide'); await shot(`07-planning-${v}`);
  });
}
await t('planning : ajouter un créneau sur 7 jours', async () => {
  await page.click('#addSlot'); await page.selectOption('[name=repeat]', '7'); await page.click('.sheet button[type=submit]'); await page.waitForTimeout(300);
  expect((await toastText()).includes('7 créneaux'), 'créneaux non ajoutés');
});
await t('clients : liste et fiche client', async () => {
  await go('/chauffeur/clients'); await page.waitForTimeout(250);
  expect((await has('Léa')), 'cliente absente'); await shot('08-clients');
});
await t('messagerie chauffeur : lire et répondre', async () => {
  await go('/chauffeur/messages'); await page.waitForTimeout(250); await shot('09-messages');
  await page.click('a.item[href^="#/chat/"]'); await page.waitForSelector('#t');
  await page.fill('#t', 'Oui, à 8h devant chez vous.'); await page.click('.composer button'); await page.waitForTimeout(300);
  expect((await has('à 8h devant chez vous')), 'message non affiché'); await shot('10-chat');
  await page.click('#quick .chip >> nth=0'); await page.waitForTimeout(300);
  expect((await has('Je suis arrivé')), 'réponse rapide non envoyée');
});
await t('finances : tableau de bord (jour / semaine / mois / année)', async () => {
  await go('/chauffeur/finances'); await page.waitForSelector('text=Bénéfice estimé');
  for (const p of ['jour', 'semaine', 'annee', 'mois']) { await page.click(`[data-p=${p}]`); await page.waitForTimeout(200); }
  expect(await has("Chiffre d'affaires"), 'stats absentes'); await shot('11-finances');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#xl')]);
  expect(dl.suggestedFilename().endsWith('.xlsx'), 'export finances absent');
});
await t('finances : ajouter une dépense', async () => {
  await go('/chauffeur/depenses'); await page.click('#add'); await page.selectOption('[name=category]', 'peage');
  await page.fill('[name=amount_ttc]', '7.40'); await page.click('.sheet button[type=submit]'); await page.waitForTimeout(300);
  expect((await has('Péage')), 'dépense absente'); await shot('12-depenses');
});
await t('carte de visite et QR code', async () => {
  await go('/chauffeur/carte'); await page.waitForTimeout(300);
  expect(await page.locator('.qr svg').count() === 1, 'QR absent'); await shot('13-qr');
});
await t('sauvegarde : téléchargement JSON', async () => {
  await go('/chauffeur/sauvegarde');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#dl')]);
  expect(JSON.parse(readFileSync(await dl.path(), 'utf8')).tables, 'sauvegarde vide');
});
await t('chauffeur : accès espace client interdit', async () => {
  await go('/client/chauffeurs'); await page.waitForTimeout(250);
  expect(page.url().includes('/chauffeur/accueil'), 'redirection absente');
});
await t('déconnexion', async () => {
  await go('/chauffeur/plus'); await page.click('#out'); await page.click('.sheet [data-ok]'); await page.waitForTimeout(300);
  expect((await has('Je suis client')), 'pas revenu à l\'accueil');
});

// ---------------- Client : parcours QR code
await t('QR code scanné sans compte : carte du chauffeur', async () => {
  await go('/d/karim01'); await page.waitForSelector('text=Karim B.'); await shot('14-carte-publique');
});
await t('inscription client depuis le QR : chauffeur ajouté automatiquement', async () => {
  await page.click('#join'); await page.waitForSelector('[name=first_name]');
  await page.fill('[name=first_name]', 'Nina'); await page.fill('[name=last_name]', 'Durand'); await page.fill('[name=email]', 'nina@test.fr');
  await page.fill('[name=password]', 'motdepasse'); await page.check('[name=cgu]'); await page.click('button[type=submit]');
  await page.waitForTimeout(800);
  expect((await has('Karim')), 'chauffeur non ajouté'); await shot('15-client-chauffeur');
});
await t('client : liste de ses chauffeurs', async () => {
  await go('/client/chauffeurs'); await page.waitForTimeout(250);
  expect((await has('Karim')), 'Karim absent'); await shot('16-client-chauffeurs');
});
await t('client : réserver une course', async () => {
  const id = await page.evaluate(() => window.__MOCK_DB__.drivers[0].id);
  await go(`/client/reserver/${id}`); await page.waitForSelector('[name=pickup_address]');
  await page.fill('[name=pickup_address]', '8 rue Oberkampf, Paris'); await page.fill('[name=dropoff_address]', 'Orly Terminal 4');
  await page.click('#pax [data-n="2"]'); await shot('17-reserver');
  await page.click('button[type=submit]'); await page.waitForTimeout(500);
  expect((await has('En attente')), 'réservation non créée'); await shot('18-trajet');
});
await t('client : date passée refusée', async () => {
  const id = await page.evaluate(() => window.__MOCK_DB__.drivers[0].id);
  await go(`/client/reserver/${id}`); await page.waitForSelector('[name=pickup_address]');
  await page.fill('[name=pickup_address]', 'A ville'); await page.fill('[name=dropoff_address]', 'B ville');
  const before = await page.evaluate(() => window.__MOCK_DB__.bookings.length);
  await page.fill('[name=date]', '2020-01-01'); await page.click('button[type=submit]'); await page.waitForTimeout(300);
  expect(await page.evaluate(() => window.__MOCK_DB__.bookings.length) === before, 'date passée acceptée');
});
await t('client : historique des trajets', async () => {
  await go('/client/trajets'); await page.waitForTimeout(250);
  expect((await has('Orly Terminal 4')), 'trajet absent'); await shot('19-trajets');
});
await t('client : écrire au chauffeur', async () => {
  await go('/client/messages'); await page.waitForTimeout(250); await page.click('a.item[href^="#/chat/"]'); await page.waitForSelector('#t');
  await page.fill('#t', 'Merci pour la course !'); await page.click('.composer button'); await page.waitForTimeout(300);
  expect((await has('Merci pour la course')), 'message client absent');
});
await t('client : profil', async () => {
  await go('/client/profil'); await page.waitForTimeout(250); expect(await page.inputValue('[name=first_name]') === 'Nina', 'profil absent'); await shot('20-client-profil');
});
await t('client : pages chauffeur interdites', async () => {
  await go('/chauffeur/factures'); await page.waitForTimeout(250); expect(page.url().includes('/client/chauffeurs'), 'accès non bloqué');
});

await t('aucune erreur JavaScript', async () => { expect(!errors.length, errors.slice(0, 3).join(' | ')); });

await browser.close(); server.close();
for (const [s, n] of results) console.log(s, n);
const ko = results.filter(([s]) => s !== 'OK   ').length;
console.log(`\nTests d'interface : ${results.length - ko} réussis, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
