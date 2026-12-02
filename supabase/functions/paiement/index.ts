// @ts-nocheck
// Mon Chauffeur — fonction « paiement » (Supabase Edge Function, gratuite, sans dépendance externe)
// Trois actions :
//   POST {action:"checkout", plan, period, code}  → ouvre une page de paiement Stripe (prix calculé par la base)
//   POST {action:"portal"}                         → ouvre l'espace Stripe « Gérer mon abonnement »
//   POST (appel de Stripe, en-tête Stripe-Signature) → applique l'événement après vérification de la signature
// Secrets à définir dans Supabase (Edge Functions › Secrets) : STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET.
// SUPABASE_URL, SUPABASE_ANON_KEY et SUPABASE_SERVICE_ROLE_KEY sont fournis automatiquement par Supabase.

const enc = new TextEncoder();
const ALLOWED_ORIGINS = ['https://willnvest.github.io'];
const TOLERANCE_S = 300;

const env = (k) => Deno.env.get(k) || '';
// Clé serveur : ancienne clé « service_role » ou nouvelle clé secrète (sb_secret_…)
function serverKey() {
  if (env('SUPABASE_SERVICE_ROLE_KEY')) return env('SUPABASE_SERVICE_ROLE_KEY');
  try { const keys = JSON.parse(env('SUPABASE_SECRET_KEYS') || '{}'); return keys.default || Object.values(keys)[0] || ''; } catch { return ''; }
}
const cors = (origin) => ({
  'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  Vary: 'Origin',
});
const json = (body, status, origin) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...cors(origin) } });

// ---------- Signature Stripe (HMAC-SHA256 sur "horodatage.corps") ----------
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
export async function verifyStripeSignature(rawBody, header, secret, nowS = Math.floor(Date.now() / 1000)) {
  if (!header || !secret) return false;
  const parts = header.split(',').map((p) => p.trim().split('='));
  const t = parts.find(([k]) => k === 't')?.[1];
  const sigs = parts.filter(([k]) => k === 'v1').map(([, v]) => v);
  if (!t || !sigs.length || !/^\d+$/.test(t)) return false;
  if (Math.abs(nowS - Number(t)) > TOLERANCE_S) return false;
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const expected = hex(await crypto.subtle.sign('HMAC', key, enc.encode(`${t}.${rawBody}`)));
  return sigs.some((s) => safeEqual(s, expected));
}

// ---------- Appels Stripe (formulaire encodé, comme l'API officielle) ----------
export function form(obj, prefix = '', out = new URLSearchParams()) {
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null || v === '') continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (typeof v === 'object') form(v, key, out); else out.append(key, String(v));
  }
  return out;
}
async function stripe(path, body, fetchImpl = fetch) {
  const r = await fetchImpl(`https://api.stripe.com/v1/${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${env('STRIPE_SECRET_KEY')}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form(body),
  });
  const data = await r.json();
  if (!r.ok) throw new Error(data?.error?.message || 'Erreur Stripe');
  return data;
}

// ---------- Base de données (clé serveur, jamais exposée) ----------
async function rpc(fn, args, fetchImpl = fetch) {
  const r = await fetchImpl(`${env('SUPABASE_URL')}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: serverKey(), Authorization: `Bearer ${serverKey()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  const data = await r.json().catch(() => null);
  if (!r.ok) throw new Error(data?.message || 'Erreur base de données');
  return data;
}
async function currentUser(req, fetchImpl = fetch) {
  const auth = req.headers.get('authorization') || '';
  if (!auth.startsWith('Bearer ')) return null;
  const r = await fetchImpl(`${env('SUPABASE_URL')}/auth/v1/user`, { headers: { Authorization: auth, apikey: env('SUPABASE_ANON_KEY') || serverKey() } });
  if (!r.ok) return null;
  const u = await r.json();
  return u?.id ? u : null;
}

// Paramètres de la page de paiement à partir du devis calculé par la base
export function sessionParams(q, userId, returnBase) {
  const p = {
    mode: q.mode,
    locale: 'fr',
    client_reference_id: userId,
    success_url: `${returnBase}#/chauffeur/abonnement?paiement=ok`,
    cancel_url: `${returnBase}#/chauffeur/abonnement?paiement=annule`,
    line_items: { 0: { quantity: 1, price_data: { currency: 'eur', unit_amount: q.amount_cents, product_data: { name: `Mon Chauffeur — ${q.name}` },
      recurring: q.mode === 'subscription' ? { interval: q.period } : undefined } } },
    metadata: { user_id: userId, plan: q.plan, period: q.period, trial_days: String(q.trial_days || 0), promotion_id: q.promotion_id || '' },
  };
  if (q.customer_id) p.customer = q.customer_id; else if (q.email) p.customer_email = q.email;
  if (q.mode === 'subscription') {
    p.subscription_data = { metadata: { user_id: userId, plan: q.plan }, trial_period_days: q.trial_days > 0 ? q.trial_days : undefined };
  } else {
    p.invoice_creation = { enabled: true };
    if (!q.customer_id) p.customer_creation = 'always';
  }
  return p;
}

export async function handle(req, fetchImpl = fetch) {
  const origin = req.headers.get('origin') || '';
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors(origin) });
  if (req.method !== 'POST') return json({ error: 'Méthode non autorisée' }, 405, origin);
  const raw = await req.text();

  // 1) Événement envoyé par Stripe
  const sig = req.headers.get('stripe-signature');
  if (sig) {
    if (!(await verifyStripeSignature(raw, sig, env('STRIPE_WEBHOOK_SECRET')))) return json({ error: 'Signature invalide' }, 400, origin);
    const event = JSON.parse(raw);
    if (event.type === 'checkout.session.async_payment_succeeded') event.type = 'checkout.session.completed';
    const result = await rpc('stripe_apply', { p_event: { type: event.type, data: { object: event.data?.object } } }, fetchImpl);
    return json({ received: true, result }, 200, origin);
  }

  // 2) Demande de l'application (utilisateur connecté)
  if (!env('STRIPE_SECRET_KEY')) return json({ error: 'Le paiement en ligne n\'est pas encore activé.' }, 503, origin);
  const user = await currentUser(req, fetchImpl);
  if (!user) return json({ error: 'Connectez-vous pour continuer.' }, 401, origin);
  let body; try { body = JSON.parse(raw || '{}'); } catch { return json({ error: 'Requête invalide' }, 400, origin); }
  const returnBase = String(body.return_url || '').split('#')[0].split('?')[0];
  if (!ALLOWED_ORIGINS.some((o) => returnBase.startsWith(o + '/'))) return json({ error: 'Adresse de retour refusée' }, 400, origin);

  try {
    if (body.action === 'checkout') {
      const q = await rpc('checkout_quote', { p_user: user.id, p_plan: body.plan, p_period: body.period, p_code: body.code || null }, fetchImpl);
      const params = sessionParams(q, user.id, returnBase);
      if (q.percent_off || q.amount_off_cents) {
        const coupon = await stripe('coupons', { duration: 'once', max_redemptions: 1, name: 'Code promotionnel',
          ...(q.percent_off ? { percent_off: q.percent_off } : { amount_off: q.amount_off_cents, currency: 'eur' }) }, fetchImpl);
        params.discounts = { 0: { coupon: coupon.id } };
      }
      const session = await stripe('checkout/sessions', params, fetchImpl);
      return json({ url: session.url }, 200, origin);
    }
    if (body.action === 'portal') {
      const q = await rpc('stripe_customer_of', { p_user: user.id }, fetchImpl);
      if (!q) return json({ error: 'Aucun abonnement payé pour ce compte.' }, 404, origin);
      const portal = await stripe('billing_portal/sessions', { customer: q, locale: 'fr', return_url: `${returnBase}#/chauffeur/abonnement` }, fetchImpl);
      return json({ url: portal.url }, 200, origin);
    }
    return json({ error: 'Action inconnue' }, 400, origin);
  } catch (e) {
    return json({ error: String(e.message || e) }, 400, origin);
  }
}

if (typeof Deno !== 'undefined' && Deno.serve && !Deno.env.get('PAIEMENT_TEST')) Deno.serve((req) => handle(req));
