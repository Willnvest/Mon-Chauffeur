// Tests de la fonction « paiement » : signature Stripe, paramètres de paiement, parcours complets (Stripe et base simulés)
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os'; import { join } from 'node:path'; import { createHmac } from 'node:crypto';
const ENV = { PAIEMENT_TEST: '1', SUPABASE_URL: 'https://db.test', SUPABASE_SERVICE_ROLE_KEY: 'srv', SUPABASE_ANON_KEY: 'anon', STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_WEBHOOK_SECRET: 'whsec_abc' };
globalThis.Deno = { env: { get: (k) => ENV[k] } };
const dir = mkdtempSync(join(tmpdir(), 'pay-'));
writeFileSync(join(dir, 'f.mjs'), readFileSync(new URL('../../supabase/functions/paiement/index.ts', import.meta.url), 'utf8'));
const F = await import(join(dir, 'f.mjs'));
let pass = 0, fail = 0;
const ok = (name, c) => { if (c) pass++; else { fail++; console.log('ÉCHEC : ' + name); } };
const sign = (body, t = Math.floor(Date.now() / 1000), secret = 'whsec_abc') => `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')}`;

// Signature
const body = '{"type":"x"}';
ok('signature valide acceptée', await F.verifyStripeSignature(body, sign(body), 'whsec_abc'));
ok('mauvaise clé refusée', !(await F.verifyStripeSignature(body, sign(body, undefined, 'whsec_autre'), 'whsec_abc')));
ok('corps modifié refusé', !(await F.verifyStripeSignature(body + ' ', sign(body), 'whsec_abc')));
ok('signature trop ancienne refusée (rejeu)', !(await F.verifyStripeSignature(body, sign(body, Math.floor(Date.now() / 1000) - 1000), 'whsec_abc')));
ok('en-tête absent refusé', !(await F.verifyStripeSignature(body, '', 'whsec_abc')));

// Paramètres
const q = { plan: 'pro', name: 'PRO', period: 'month', amount_cents: 990, mode: 'subscription', trial_days: 30, email: 'a@b.c' };
const p = F.form(F.sessionParams(q, 'u1', 'https://willnvest.github.io/Mon-Chauffeur/'));
ok('prix venant de la base', p.get('line_items[0][price_data][unit_amount]') === '990');
ok('abonnement mensuel', p.get('line_items[0][price_data][recurring][interval]') === 'month' && p.get('mode') === 'subscription');
ok('essai gratuit transmis', p.get('subscription_data[trial_period_days]') === '30');
ok('utilisateur identifié dans les métadonnées', p.get('metadata[user_id]') === 'u1' && p.get('metadata[plan]') === 'pro');
ok('retour vers la page abonnement', p.get('success_url') === 'https://willnvest.github.io/Mon-Chauffeur/#/chauffeur/abonnement?paiement=ok');
ok('paiement en français et en euros', p.get('locale') === 'fr' && p.get('line_items[0][price_data][currency]') === 'eur');
const p1 = F.form(F.sessionParams({ ...q, period: 'once', mode: 'payment', trial_days: 0, customer_id: 'cus_9' }, 'u1', 'https://x/'));
ok('paiement unique : facture Stripe + client existant', p1.get('invoice_creation[enabled]') === 'true' && p1.get('customer') === 'cus_9' && !p1.has('line_items[0][price_data][recurring][interval]'));

// Parcours complets avec faux Stripe / fausse base
const calls = [];
const fake = async (url, opt = {}) => {
  calls.push({ url, opt });
  const R = (status, data) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
  if (url.endsWith('/auth/v1/user')) return opt.headers.Authorization === 'Bearer bon' ? R(200, { id: 'u1' }) : R(401, {});
  if (url.endsWith('/rpc/checkout_quote')) { const a = JSON.parse(opt.body); return a.p_code === 'FAUX' ? R(400, { message: 'Code promotionnel invalide ou expiré' }) : R(200, { ...q, trial_days: 0, percent_off: a.p_code ? 50 : null }); }
  if (url.endsWith('/rpc/stripe_apply')) return R(200, 'droit accordé');
  if (url.endsWith('/rpc/stripe_customer_of')) return R(200, JSON.parse(opt.body).p_user === 'u1' ? 'cus_1' : null);
  if (url.includes('api.stripe.com/v1/coupons')) return R(200, { id: 'co_1' });
  if (url.includes('api.stripe.com/v1/checkout/sessions')) return R(200, { url: 'https://checkout.stripe.com/c/pay/1' });
  if (url.includes('api.stripe.com/v1/billing_portal')) return R(200, { url: 'https://billing.stripe.com/p/1' });
  return R(404, {});
};
const call = (b, headers = {}) => F.handle(new Request('https://fn/paiement', { method: 'POST', headers: { origin: 'https://willnvest.github.io', ...headers }, body: typeof b === 'string' ? b : JSON.stringify(b) }), fake);
const RET = 'https://willnvest.github.io/Mon-Chauffeur/';
let r = await call({ action: 'checkout', plan: 'pro', period: 'month', return_url: RET });
ok('sans connexion → refusé', r.status === 401);
r = await call({ action: 'checkout', plan: 'pro', period: 'month', return_url: RET }, { authorization: 'Bearer bon' });
ok('paiement : lien Stripe renvoyé', r.status === 200 && (await r.json()).url.startsWith('https://checkout.stripe.com/'));
ok('le prix envoyé à Stripe vient de la base', new URLSearchParams(calls.findLast((c) => c.url.includes('checkout/sessions')).opt.body).get('line_items[0][price_data][unit_amount]') === '990');
calls.length = 0;
r = await call({ action: 'checkout', plan: 'pro', period: 'month', code: 'BIENVENUE50', return_url: RET }, { authorization: 'Bearer bon' });
ok('code promo → coupon Stripe appliqué une fois', r.status === 200 && calls.some((c) => c.url.includes('/coupons') && new URLSearchParams(c.opt.body).get('percent_off') === '50')
  && new URLSearchParams(calls.findLast((c) => c.url.includes('checkout/sessions')).opt.body).get('discounts[0][coupon]') === 'co_1');
r = await call({ action: 'checkout', plan: 'pro', period: 'month', code: 'FAUX', return_url: RET }, { authorization: 'Bearer bon' });
ok('code invalide → message clair', r.status === 400 && (await r.json()).error.includes('invalide'));
r = await call({ action: 'checkout', plan: 'pro', period: 'month', return_url: 'https://pirate.example/' }, { authorization: 'Bearer bon' });
ok('adresse de retour étrangère refusée', r.status === 400);
r = await call({ action: 'portal', return_url: RET }, { authorization: 'Bearer bon' });
ok('espace « Gérer mon abonnement »', r.status === 200 && (await r.json()).url.startsWith('https://billing.stripe.com/'));
const evt = JSON.stringify({ id: 'evt_1', type: 'checkout.session.completed', data: { object: { id: 'cs_1' } } });
r = await call(evt, { 'stripe-signature': sign(evt) });
ok('événement Stripe signé → appliqué', r.status === 200 && (await r.json()).result === 'droit accordé');
calls.length = 0;
r = await call(evt, { 'stripe-signature': sign(evt, undefined, 'whsec_faux') });
ok('événement falsifié → refusé sans toucher la base', r.status === 400 && !calls.some((c) => c.url.includes('/rpc/')));
r = await F.handle(new Request('https://fn/paiement', { method: 'OPTIONS', headers: { origin: 'https://willnvest.github.io' } }), fake);
ok('CORS limité au site de l\'application', r.headers.get('access-control-allow-origin') === 'https://willnvest.github.io');
ENV.STRIPE_SECRET_KEY = '';
r = await call({ action: 'checkout', plan: 'pro', period: 'month', return_url: RET }, { authorization: 'Bearer bon' });
ok('Stripe pas encore configuré → message clair', r.status === 503);
console.log(`Tests paiement : ${pass} réussis, ${fail} échec(s)`);
process.exit(fail ? 1 : 0);
