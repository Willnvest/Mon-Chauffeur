// Tests d'interface de bout en bout (navigateur Chromium, écran de téléphone 390×844),
// avec le faux serveur en mémoire (tests/ui/mock-backend.js).
// Usage : node tests/ui/run.mjs   (captures d'écran dans /tmp/ui-shots)
import { createRequire } from 'module';
import { readFileSync, writeFileSync, mkdirSync, statSync } from 'fs';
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
  if (p === '/vendor/supabase.js') { res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end('window.supabase = { createClient() { throw new Error("réseau désactivé en test"); } };'); }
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
// Taille d'écran : 390×844 (iPhone 14) par défaut ; VIEWPORT=360x740 pour un petit Android
const [VW, VH] = (process.env.VIEWPORT || '390x844').split('x').map(Number);
const ctx = await browser.newContext({ viewport: { width: VW, height: VH }, deviceScaleFactor: 2, locale: 'fr-FR', timezoneId: 'Europe/Paris', acceptDownloads: true, hasTouch: true });
// Toute requête vers un domaine extérieur est bloquée : l'application ne doit dépendre d'aucun CDN.
const external = [];
await ctx.route(/^https?:\/\/(?!localhost)/, (r) => { external.push(r.request().url()); r.abort(); });
await ctx.addInitScript({ content: readFileSync(new URL('./mock-backend.js', import.meta.url), 'utf8') });
const page = await ctx.newPage();
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
if (process.env.DEBUG) { page.on('console', (m) => console.log('  [console]', m.type(), m.text().slice(0, 200))); await ctx.addInitScript('addEventListener("hashchange", () => console.log("hashchange", location.hash))'); }
const EXPECTED = /mot de passe incorrect/i; // erreurs volontairement provoquées par les tests
page.on('console', (m) => { if (m.type() === 'error' && !EXPECTED.test(m.text())) errors.push('console: ' + m.text()); });
const URL0 = 'http://localhost:8765/';
const go = async (hash) => { await page.evaluate((h) => { location.hash = h; }, hash); await page.waitForTimeout(250); };
const overflow = [];
const shot = async (n) => {
  // aucun écran ne doit déborder horizontalement (contenu coupé sur petit téléphone)
  const o = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth).catch(() => 0);
  if (o > 1) overflow.push(`${n} (+${o}px)`);
  return page.screenshot({ path: `${SHOTS}/${n}.png`, fullPage: false });
};
const text = async () => (await page.locator('#app').innerText()).toLowerCase();
const toastText = async () => (await page.locator('.toast').first().innerText().catch(() => ''));

await page.goto(URL0);
await page.waitForSelector('.screen');

// ---------------- Accueil public
await t('accueil public : choix client / chauffeur', async () => {
  expect((await has('Je suis chauffeur')), 'bouton chauffeur absent'); await shot('01-accueil');
});
await t('installation : bannière « Installer Mon Chauffeur » et marche à suivre', async () => {
  await page.waitForSelector('#install-banner'); await shot('00-installer');
  await page.click('[data-install]'); await page.waitForSelector('text=Installer l\'application');
  await page.click('.sheet [data-close]');
  await page.click('[data-later]'); expect(!(await page.$('#install-banner')), 'bannière toujours visible');
  await page.reload(); await page.waitForTimeout(2000); expect(!(await page.$('#install-banner')), 'bannière revenue malgré « plus tard »');
});
await t('installation : Chrome confirme que l\'application est installable (Android)', async () => {
  const cdp = await ctx.newCDPSession(page);
  const { installabilityErrors } = await cdp.send('Page.getInstallabilityErrors');
  expect(!installabilityErrors.length, JSON.stringify(installabilityErrors));
  const m = JSON.parse((await cdp.send('Page.getAppManifest')).data);
  expect(m.display === 'standalone' && m.icons.some((i) => i.purpose === 'maskable'), 'manifeste incomplet');
  for (const sel of ['link[rel=apple-touch-icon]', 'meta[name=apple-mobile-web-app-capable]', 'meta[name=apple-mobile-web-app-title]']) expect(await page.$(sel), 'iPhone : ' + sel + ' absent');
  await cdp.detach();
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
await t('notifications : mise en service automatique par l\'administrateur principal', async () => {
  await page.waitForFunction(() => window.__MOCK_DB__.push.config, null, { timeout: 5000 });
  const c = await page.evaluate(() => window.__MOCK_DB__.push.config);
  expect(/^[A-Za-z0-9_-]{87}$/.test(c.public_key), 'clé publique invalide : ' + c.public_key);
  expect(c.private_jwk.kty === 'EC' && c.private_jwk.crv === 'P-256' && c.private_jwk.d?.length === 43, 'clé privée invalide');
  expect(c.function_url === 'https://afzhwaezrxfiyqbevzqz.supabase.co/functions/v1/notifications', 'adresse de la fonction : ' + c.function_url);
});
await t('notifications : activation depuis le menu Plus', async () => {
  await ctx.grantPermissions(['notifications']);
  await go('/chauffeur/plus'); await page.click('#notif');
  await page.waitForSelector('text=/Notifications activées/');
  await go('/chauffeur');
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
await t('bon de réservation : 7 mentions affichées et PDF', async () => {
  await page.click('text=Bon de réservation'); await page.waitForSelector('#slip');
  for (const m of ['registre VTC', 'SIREN', 'Léa Martin', '0600000002', 'Date et heure de la réservation', 'prise en charge', '12 rue de Rivoli']) expect(await has(m), 'mention absente : ' + m);
  expect(!(await has('Bon incomplet')), 'bon signalé incomplet');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#pdf')]);
  expect(readFileSync(await dl.path()).subarray(0, 5).toString() === '%PDF-', 'PDF invalide'); await shot('28-bon'); await page.goBack(); await page.waitForSelector('#start');
});
await t('sécurité : bouton SOS pendant la course (secours, alerte, position facultative)', async () => {
  await page.click('#sos'); await page.waitForSelector('a[href="tel:112"]');
  await page.uncheck('#loc'); await page.click('#alert'); await page.waitForSelector('text=L\'équipe Mon Chauffeur est prévenue');
  const a = await page.evaluate(() => window.__MOCK_DB__.alerts.at(-1));
  expect(a && a.booking_id && a.lat == null && !a.location_shared, 'alerte incorrecte : ' + JSON.stringify(a));
  await shot('29-sos'); await page.click('.modal-back', { position: { x: 5, y: 5 } }); await page.waitForSelector('#start');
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
await t('facture électronique : XML Factur-X et PDF avec XML intégré', async () => {
  await page.click('summary:has-text("Facture électronique")');
  const [x] = await Promise.all([page.waitForEvent('download'), page.click('#fx-xml')]);
  const xml = readFileSync(await x.path(), 'utf8');
  expect(xml.includes('urn:factur-x.eu:1p0:basic') && xml.includes('<ram:TypeCode>380</ram:TypeCode>'), 'XML Factur-X invalide');
  writeFileSync('/tmp/ui-facturx.xml', xml);
  const [p] = await Promise.all([page.waitForEvent('download'), page.click('#fx-pdf')]);
  const pdf = readFileSync(await p.path()); writeFileSync('/tmp/ui-facturx.pdf', pdf);
  expect(pdf.subarray(0, 5).toString() === '%PDF-' && pdf.includes(Buffer.from('factur-x.xml')), 'PDF sans XML intégré');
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
await t('messagerie : message envoyé hors connexion puis renvoyé au retour du réseau', async () => {
  await ctx.setOffline(true); await page.waitForSelector('#offline');
  await page.fill('#t', 'Message dans un tunnel'); await page.click('.composer button');
  await page.waitForSelector('text=toucher pour réessayer');
  const before = await page.evaluate(() => window.__MOCK_DB__.messages.filter((m) => m.body === 'Message dans un tunnel').length);
  await ctx.setOffline(false); await page.waitForTimeout(800);
  expect(!(await page.$('#offline')), 'bannière hors connexion restée');
  expect(!(await has('toucher pour réessayer')), 'message toujours en échec');
  const after = await page.evaluate(() => window.__MOCK_DB__.messages.filter((m) => m.body === 'Message dans un tunnel').length);
  expect(before === 0 && after === 1, `envoi : ${before} → ${after}`);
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
await t('documents : envoi d\'une carte VTC', async () => {
  await go('/chauffeur/documents'); await page.waitForSelector('text=Mes documents');
  await page.click('[data-up=carte_vtc]');
  await page.setInputFiles('.sheet input[type=file]', { name: 'carte.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 test') });
  await page.click('.sheet button[type=submit]'); await page.waitForTimeout(300);
  expect(await has('En cours de vérification'), 'document non envoyé'); await shot('21-documents');
});
await t('documents : fichier non accepté refusé', async () => {
  await page.click('[data-up=permis]');
  await page.setInputFiles('.sheet input[type=file]', { name: 'virus.exe', mimeType: 'application/x-msdownload', buffer: Buffer.from('MZ') });
  await page.click('.sheet button[type=submit]'); await page.waitForTimeout(200);
  expect((await toastText()).includes('Format'), 'format accepté'); await page.keyboard.press('Escape');
  await page.locator('.modal-back').click({ position: { x: 5, y: 5 } }).catch(() => {});
});
await t('outils pro : grille tarifaire, simulateur et forfait', async () => {
  await go('/chauffeur/tarifs'); await page.waitForSelector('#grid');
  for (const [k, v] of [['base_fare', '5'], ['per_km', '1,8'], ['per_min', '0,4'], ['minimum_fare', '15']]) await page.fill(`#grid [name=${k}]`, v);
  await page.click('#grid button'); await page.waitForSelector('text=Grille enregistrée');
  await page.fill('#km', '20'); await page.fill('#min', '25');
  expect(await has('51,00'), 'simulateur : 5 + 36 + 10 = 51 € attendu');
  await page.fill('#flat [name=label]', 'Gare → Aéroport'); await page.fill('#flat [name=price]', '60'); await page.click('#flat button');
  await page.waitForSelector('text=Gare → Aéroport'); await shot('32-tarifs');
});
await t('outils pro : devis envoyé à un client (numéroté)', async () => {
  await go('/chauffeur/devis/nouveau'); await page.waitForSelector('#f');
  await page.selectOption('#f [name=client_id]', { index: 1 });
  await page.fill('#f [name=pickup_address]', 'Hôtel Intercontinental'); await page.fill('#f [name=dropoff_address]', 'Aéroport Marseille');
  await page.click('summary:has-text("Calculer avec mes tarifs")'); await page.click('[data-p="60"]');
  expect(await page.inputValue('#f [name=amount_ttc]') === '60', 'forfait non repris');
  await page.click('#f button[value=send]'); await page.waitForSelector('text=/Devis D-2026-0001 envoyé/');
  expect(await page.evaluate(() => window.__MOCK_DB__.quotes[0].status) === 'sent', 'devis non envoyé'); await shot('33-devis');
});
await t('outils pro : fidélité et page professionnelle', async () => {
  await go('/chauffeur/fidelite'); await page.waitForSelector('#f');
  await page.check('#f [name=enabled]'); await page.fill('#f [name=rides]', '5'); await page.click('#f button'); await page.waitForSelector('text=Programme enregistré');
  await go('/chauffeur/page-pro'); await page.waitForSelector('#f');
  await page.check('#f [name=on]'); await page.check('#f [name=prices]'); await page.fill('#f [name=zone]', 'Marseille et aéroport'); await page.click('#f button');
  await page.waitForSelector('text=Page enregistrée');
  await page.click('a:has-text("Aperçu")'); await page.waitForFunction(() => location.hash.startsWith('#/d/')); await page.waitForSelector('.section-title:has-text("Forfaits")');
  expect(await has('Marseille et aéroport'), 'zone absente : ' + (await text()).slice(0, 700)); expect(await has('Gare → Aéroport'), 'forfait absent : ' + (await text()).slice(0, 600)); await shot('34-page-pro');
});
await t('abonnement : choisir une formule et payer (Stripe)', async () => {
  await go('/chauffeur/plus'); await page.click('a[href="#/chauffeur/abonnement"]'); await page.waitForSelector('[data-buy=pro]');
  expect(await has('9,90'), 'prix mensuel absent'); expect(!(await has('Centre de tarification')), 'centre de tarification visible côté chauffeur');
  await page.click('[data-period=year]'); expect(await has('99,00'), 'prix annuel absent');
  await page.fill('#code', 'FAUX'); await page.click('[data-buy=pro]'); await page.waitForSelector('.toast.err');
  expect((await page.textContent('.toast.err')).includes('Code promotionnel invalide'), 'erreur de code non affichée');
  await page.fill('#code', 'BIENVENUE50'); await page.click('[data-buy=pro]'); await page.waitForSelector('text=Paiement reçu');
  const last = await page.evaluate(() => window.__lastPayment);
  expect(last.action === 'checkout' && last.plan === 'pro' && last.period === 'year' && last.code === 'BIENVENUE50', 'demande de paiement incorrecte : ' + JSON.stringify(last));
  await go('/chauffeur/abonnement?paiement=annule'); await page.waitForSelector('text=aucun montant');
  await page.evaluate(() => { window.__MOCK_DB__.ents = [{ id: 'e1', plan_key: 'pro', source: 'paid', starts_at: new Date(Date.now() - 864e5).toISOString(), ends_at: new Date(Date.now() + 30 * 864e5).toISOString(), revoked_at: null, stripe_subscription_id: 'sub_1' }]; });
  await go('/chauffeur/plus'); await go('/chauffeur/abonnement'); await page.waitForSelector('#portal');
  expect(await has('Formule active'), 'formule active non affichée'); expect(await has('Renouvelée automatiquement'), 'renouvellement non indiqué');
  await page.click('#portal'); await page.waitForTimeout(300);
  expect((await page.evaluate(() => window.__lastPayment)).action === 'portal', 'espace de gestion non ouvert');
  await page.evaluate(() => { window.__MOCK_DB__.ents = []; }); await shot('35-abonnement');
});
await t('admin : entrée « Administration » visible pour l\'administrateur', async () => {
  await go('/chauffeur/plus'); expect(await has('Administration'), 'entrée absente');
  await page.click('a[href="#/admin"]'); await page.waitForSelector('text=Gestion');
  expect(await has('Documents à vérifier'), 'statistiques absentes'); await shot('22-admin');
});
await t('admin : rechercher et suspendre un compte avec motif', async () => {
  await go('/admin/comptes'); await page.fill('[name=q]', 'léa'); await page.click('#sf button'); await page.waitForTimeout(250);
  await page.click('a.item[href^="#/admin/compte/"]'); await page.waitForSelector('#susp');
  await page.click('#susp'); await page.fill('.sheet [name=reason]', 'Test de suspension'); await page.click('.sheet button[type=submit]'); await page.waitForTimeout(300);
  expect(await has('Compte suspendu le'), 'suspension non affichée'); await shot('23-admin-compte');
});
await t('admin : valider un document', async () => {
  await go('/admin/documents'); await page.waitForSelector('[data-ok]'); await page.click('[data-ok]'); await page.waitForTimeout(300);
  expect(await has('Aucun document en attente'), 'document non validé');
});
await t('admin : désactiver un service', async () => {
  await go('/admin/services'); await page.click('[data-en=quotes]'); await page.waitForTimeout(250);
  expect(await page.evaluate(() => window.__MOCK_DB__.services.find((s) => s.key === 'quotes').enabled) === false, 'service toujours actif');
});
await t('tarifs : modifier le prix PRO et garder l\'historique', async () => {
  await go('/admin/tarifs'); await page.fill('[data-plan=pro] [name=price_month]', '12.90'); await page.click('[data-plan=pro] button[type=submit]'); await page.waitForTimeout(250);
  expect(await page.evaluate(() => window.__MOCK_DB__.plans.find((p) => p.key === 'pro').price_month_cents) === 1290, 'prix non enregistré'); await shot('24-tarifs');
});
await t('tarifs : facturation indépendante, sécurité toujours gratuite', async () => {
  await page.click('[data-t=facturation]'); await page.waitForTimeout(200);
  await page.click('[data-bill=invoices]'); await page.waitForTimeout(250);
  const db = await page.evaluate(() => window.__MOCK_DB__.services);
  expect(db.find((x) => x.key === 'invoices').billing_enabled && db.find((x) => x.key === 'invoices').enabled, 'facturation/disponibilité liées');
  expect(await page.locator('[data-bill=safety]').count() === 0, 'sécurité facturable');
});
await t('tarifs : créer une promotion datée', async () => {
  await page.click('[data-t=promos]'); await page.click('#newPromo');
  await page.fill('.sheet [name=name]', 'Lancement'); await page.fill('.sheet [name=code]', 'LANCEMENT'); await page.fill('.sheet [name=value]', '30');
  await page.click('.sheet button[type=submit]'); await page.waitForTimeout(250);
  expect(await has('LANCEMENT'), 'promotion absente');
});
await t('gratuités : offrir 60 jours PREMIUM à des chauffeurs choisis', async () => {
  await page.click('[data-t=gratuites]'); await page.click('#bulk'); await page.waitForSelector('.sheet #next');
  await page.check('.sheet input[type=checkbox] >> nth=0'); await page.click('.sheet #next');
  await page.waitForSelector('.sheet [name=days]'); await page.click('.sheet button[type=submit]'); await page.waitForTimeout(300);
  expect(await page.evaluate(() => window.__MOCK_DB__.entitlements.length) === 1, 'gratuité non créée');
  expect(await has('PREMIUM'), 'gratuité non listée');
});
await t('admins : ajouter un administrateur secondaire avec permissions', async () => {
  await go('/admin/admins'); await page.click('#add'); await page.fill('.sheet [name=email]', 'lea@test.fr');
  await page.check('.sheet input[value=documents]'); await page.click('.sheet button[type=submit]'); await page.waitForTimeout(300);
  expect(await has('Léa'), 'admin absent'); await shot('25-admins');
});
await t('journal : actions sensibles tracées', async () => {
  await go('/admin/journal'); await page.waitForTimeout(250);
  expect(await has('Compte suspendu') && await has('Document validé'), 'journal incomplet'); await shot('26-journal');
});
await t('chauffeur : accès espace client interdit', async () => {
  await go('/client/chauffeurs'); await page.waitForTimeout(250);
  expect(page.url().includes('/chauffeur/accueil'), 'redirection absente');
});
await t('sécurité : 3 contacts de confiance au maximum', async () => {
  await go('/securite'); await page.waitForSelector('#add');
  for (const [n, ph] of [['Maman', '0612345678'], ['Julie', '0611111111'], ['Paul', '0622222222']]) {
    await page.fill('#add [name=name]', n); await page.fill('#add [name=phone]', ph); await page.click('#add button'); await page.waitForSelector(`text=${n}`);
  }
  expect(!(await page.$('#add')), 'formulaire encore visible après 3 contacts'); expect(await has('(3/3)'), 'compteur absent'); await shot('30-securite');
});
await t('admin : alerte SOS traitée, position affichée seulement sur demande (journalisée)', async () => {
  await go('/admin'); await page.click('a[href="#/admin/incidents"]'); await page.waitForSelector('text=SOS ·');
  await page.click('a[href^="#/admin/incident/"]'); await page.waitForSelector('#f');
  expect(await page.evaluate(() => window.__MOCK_DB__.locationViews) === 0, 'position consultée sans demande');
  await page.selectOption('#f [name=status]', 'resolved'); await page.fill('#f [name=note]', 'Appel passé'); await page.click('#f button');
  await page.waitForSelector('text=Enregistré');
  expect(await page.evaluate(() => window.__MOCK_DB__.alerts.at(-1).status) === 'resolved', 'statut non enregistré'); await shot('31-incident');
});
await t('application Android : bulle flottante proposée dans l\'application native', async () => {
  await page.evaluate(() => localStorage.removeItem('nativeApp'));
  await go('/chauffeur/plus'); await page.waitForTimeout(300);
  expect(!(await page.$('a[href="monchauffeur://bulle"]')), 'bulle proposée hors application native');
  await page.evaluate(async () => { history.replaceState(null, '', location.pathname + '?app=android#/chauffeur'); (await import('./js/lib/native.js')).detectNative(); });
  await go('/chauffeur/plus'); await page.waitForSelector('a[href="monchauffeur://bulle"]');
  expect(!page.url().includes('app=android'), 'adresse non nettoyée : ' + page.url());
  await shot('37-bulle'); await page.evaluate(() => localStorage.removeItem('nativeApp'));
});
await t('lien de confirmation d\'un autre compte ouvert dans l\'application déjà connectée → bon compte affiché', async () => {
  const client = await page.evaluate(() => window.__MOCK_DB__.profiles.find((p) => p.role === 'client' && !p.suspended_at));
  await page.evaluate((id) => { location.hash = `#access_token=${id}&refresh_token=x&expires_in=3600&type=signup`; }, client.id);
  await page.waitForSelector('text=Adresse e-mail confirmée'); await page.waitForTimeout(800);
  expect((await page.evaluate(() => location.hash)).startsWith('#/client'), 'adresse : ' + (await page.evaluate(() => location.hash)));
  expect(!(await has('Vous êtes disponible')), 'écran chauffeur encore affiché');
  // ancien lien « mot de passe oublié » (deux #) : écran « Nouveau mot de passe » du bon compte
  await page.evaluate((id) => { window.__h = []; const r = history.replaceState.bind(history); history.replaceState = (a, b, u) => { window.__h.push('R ' + u); r(a, b, u); };
    window.addEventListener('hashchange', () => window.__h.push('H ' + location.hash));
    location.hash = `#/nouveau-mot-de-passe#access_token=${id}&refresh_token=x&type=recovery`; }, client.id);
  await page.waitForTimeout(800);
  expect((await page.evaluate(() => location.hash)) === '#/nouveau-mot-de-passe', 'mot de passe : ' + (await page.evaluate(() => location.hash + ' | ' + window.__h.join(' ; '))));
  await page.evaluate(() => { location.hash = '#error_description=Email+link+is+invalid+or+has+expired'; });
  await page.waitForSelector('text=Ce lien a expiré');
  // retour au compte chauffeur pour la suite
  await page.evaluate(() => { const d = window.__MOCK_DB__.profiles.find((p) => p.role === 'driver' && p.first_name === 'Karim'); location.hash = `#access_token=${d.id}&refresh_token=x&type=magiclink`; });
  await page.waitForTimeout(1000);
  expect((await page.evaluate(() => location.hash)).startsWith('#/chauffeur'), 'retour chauffeur : ' + (await page.evaluate(() => location.hash)));
});
await t('déconnexion', async () => {
  await go('/chauffeur/plus'); await page.click('#out'); await page.click('.sheet [data-ok]'); await page.waitForTimeout(300);
  expect((await has('Je suis client')), 'pas revenu à l\'accueil');
});

await t('compte suspendu : écran dédié et aucun accès', async () => {
  await go('/connexion'); await page.fill('[name=email]', 'lea@test.fr'); await page.fill('[name=password]', 'motdepasse'); await page.click('button[type=submit]');
  await page.waitForSelector('text=Compte suspendu'); expect(await has('Test de suspension'), 'motif absent');
  await go('/client/chauffeurs'); await page.waitForTimeout(200); expect(page.url().includes('/compte-suspendu'), 'accès non bloqué'); await shot('27-suspendu');
  await page.click('#out'); await page.waitForTimeout(300);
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
  await page.click('#pax [data-n="2"]'); await page.fill('[name=client_phone]', '0612345678'); await shot('17-reserver');
  await page.click('button[type=submit]'); await page.waitForTimeout(500);
  expect((await has('En attente')), 'réservation non créée : ' + (await text()).slice(0, 300)); await shot('18-trajet');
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
await t('client : devis reçu puis accepté → demande de course', async () => {
  await page.evaluate(() => { const db = window.__MOCK_DB__; const me = localStorage.getItem('mockUid');
    db.contacts.filter((c) => c.client_id === me).forEach(() => {});
    db.quotes.push({ id: 'q-test', driver_id: db.drivers[0].id, client_id: me, status: 'sent', number: 'D-2026-0009', client_name: 'Nina', amount_ttc: 85,
      pickup_address: 'Vieux-Port', dropoff_address: 'Cassis', pickup_at: new Date(Date.now() + 5 * 864e5).toISOString(), passengers: 2, luggage: 1, valid_until: '2099-01-01', sent_at: new Date().toISOString() }); });
  await go('/client/trajets'); await page.waitForSelector('text=Devis à accepter'); await page.click('a[href="#/client/devis/q-test"]');
  await page.waitForSelector('#yes'); await shot('35-devis-client'); await page.click('#yes'); await page.fill('#ph', '0612121212'); await page.click('#ok');
  await page.waitForSelector('text=Devis accepté');
  const st = await page.evaluate(() => { const db = window.__MOCK_DB__; const q = db.quotes.find((x) => x.id === 'q-test'); const b = db.bookings.find((x) => x.id === q.booking_id); return [q.status, b?.price, b?.status]; });
  expect(st[0] === 'accepted' && st[1] === 85 && st[2] === 'pending', 'devis non transformé en demande : ' + st);
});
await t('client : profil', async () => {
  await go('/client/profil'); await page.waitForTimeout(250); expect(await page.inputValue('[name=first_name]') === 'Nina', 'profil absent'); await shot('20-client-profil');
});
await t('client : pages chauffeur interdites', async () => {
  await go('/chauffeur/factures'); await page.waitForTimeout(250); expect(page.url().includes('/client/chauffeurs'), 'accès non bloqué');
});

await t('client : aucun accès à l\'administration', async () => {
  await go('/client/profil'); await page.waitForTimeout(200); expect(!(await has('Administration')), 'entrée admin visible');
  await go('/admin/tarifs'); await page.waitForTimeout(200); expect(!page.url().includes('/admin'), 'tarifs accessibles');
});
await t('client : signaler un chauffeur (confidentiel)', async () => {
  await go('/client/chauffeurs'); await page.click('a[href^="#/client/chauffeur/"]'); await page.waitForSelector('#report');
  await page.click('#report'); await page.waitForSelector('#desc');
  await page.fill('#desc', 'court'); await page.click('#send'); await page.waitForSelector('text=10 caractères minimum');
  await page.selectOption('#cat', 'conduite'); await page.fill('#desc', 'Conduite trop rapide sur la rocade'); await page.click('#send');
  await page.waitForSelector('text=Signalement envoyé');
  expect(await page.evaluate(() => window.__MOCK_DB__.reports.length) === 1, 'signalement non enregistré');
  await go('/securite'); await page.waitForSelector('text=Conduite dangereuse');
});
await t('client : suppression du compte (copie téléchargée, confirmation SUPPRIMER)', async () => {
  await go('/client/sauvegarde'); await page.click('#del'); await page.waitForSelector('#confirm');
  await page.fill('#confirm', 'oui'); await page.click('#go'); await page.waitForSelector('text=Tapez SUPPRIMER');
  expect(await page.evaluate(() => !window.__MOCK_DB__.deleted), 'supprimé sans confirmation');
  await page.fill('#confirm', 'supprimer');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#go')]);
  expect(JSON.parse(readFileSync(await dl.path(), 'utf8')).tables, 'copie des données invalide');
  await page.waitForSelector('text=Votre compte a été supprimé');
  expect(await page.evaluate(() => window.__MOCK_DB__.deleted === 1), 'compte non supprimé');
  await page.waitForTimeout(2500);
  expect(await has('Client') || await has('Chauffeur'), 'pas revenu à l\'accueil');
});
await t('aucune requête vers un service extérieur (CDN)', async () => { expect(!external.length, external.slice(0, 3).join(' | ')); });
await t('pages légales : mentions, CGU, confidentialité accessibles sans compte', async () => {
  for (const [r, txt] of [['/mentions-legales', 'SIRET 833 990 500 00013'], ['/cgu', 'exploitant VTC indépendant'], ['/confidentialite', 'effacée au bout de 30 jours']]) {
    await go(r); await page.waitForSelector(`text=${txt}`); await shot('36-legal' + r.replace(/\//g, '-'));
  }
});
await t('aucun écran ne déborde en largeur', async () => { expect(!overflow.length, overflow.join(', ')); });
await t('aucune erreur JavaScript', async () => { expect(!errors.length, errors.slice(0, 3).join(' | ')); });

await browser.close(); server.close();
for (const [s, n] of results) console.log(s, n);
const ko = results.filter(([s]) => s !== 'OK   ').length;
console.log(`\nTests d'interface : ${results.length - ko} réussis, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
