// @ts-nocheck
// Mon Chauffeur — fonction « notifications » (Supabase Edge Function, gratuite)
// Rôle : chiffrer et envoyer les notifications Web Push (RFC 8291 + VAPID RFC 8292).
// Elle ne garde aucun secret et ne lit pas la base : la base lui transmet, pour chaque envoi,
// la clé de signature et les abonnements des destinataires. Code sans dépendance externe.

const enc = new TextEncoder();
const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
const concat = (...parts) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let i = 0; for (const p of parts) { out.set(p, i); i += p.length; } return out; };
async function hmac(key, data) {
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, data));
}

// Jeton VAPID (JWT ES256) prouvant que l'envoi vient bien de notre application
export async function vapidHeader(endpoint, vapid) {
  const header = b64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64u(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: vapid.subject })));
  const key = await crypto.subtle.importKey('jwk', vapid.private_jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(`${header}.${claims}`));
  return `vapid t=${header}.${claims}.${b64u(sig)}, k=${vapid.public_key}`;
}

// Chiffrement du contenu (aes128gcm) : seul le téléphone destinataire peut le lire
export async function encryptPayload(p256dh, authSecret, plaintext) {
  const uaPublic = unb64u(p256dh), auth = unb64u(authSecret);
  const eph = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', eph.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, eph.privateKey, 256));
  const prkKey = await hmac(auth, ecdh);
  const ikm = await hmac(prkKey, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic, new Uint8Array([1])));
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, concat(enc.encode('Content-Encoding: aes128gcm\0'), new Uint8Array([1])))).slice(0, 16);
  const nonce = (await hmac(prk, concat(enc.encode('Content-Encoding: nonce\0'), new Uint8Array([1])))).slice(0, 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, concat(enc.encode(plaintext), new Uint8Array([2]))));
  const head = new Uint8Array(21); head.set(salt); new DataView(head.buffer).setUint32(16, 4096); head[20] = 65;
  return concat(head, asPublic, cipher);
}

// Seuls les services officiels de notification sont contactés (Google, Apple, Mozilla, Microsoft)
export const PUSH_HOSTS = /(^|\.)(fcm\.googleapis\.com|push\.apple\.com|push\.services\.mozilla\.com|notify\.windows\.com)$/;

export async function sendOne(sub, payload, vapid, fetchFn = fetch) {
  const url = new URL(sub.endpoint);
  if (url.protocol !== 'https:' || !PUSH_HOSTS.test(url.hostname)) return { endpoint: sub.endpoint, status: 0, error: 'service non autorisé' };
  const body = await encryptPayload(sub.p256dh, sub.auth, JSON.stringify(payload));
  const res = await fetchFn(sub.endpoint, { method: 'POST', body, headers: {
    'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '86400', Urgency: 'high',
    Authorization: await vapidHeader(sub.endpoint, vapid) } });
  return { endpoint: sub.endpoint, status: res.status };
}

export async function handle(req, fetchFn = fetch) {
  if (req.method !== 'POST') return new Response('ok');
  let job; try { job = await req.json(); } catch { return new Response('JSON invalide', { status: 400 }); }
  const { vapid, payload, subscriptions } = job || {};
  if (!vapid?.private_jwk || !vapid?.public_key || !payload || !Array.isArray(subscriptions)) return new Response('Requête incomplète', { status: 400 });
  const results = await Promise.all(subscriptions.slice(0, 20).map((s) => sendOne(s, payload, vapid, fetchFn).catch((e) => ({ endpoint: s.endpoint, status: 0, error: String(e) }))));
  return new Response(JSON.stringify({ results }), { headers: { 'Content-Type': 'application/json' } });
}

if (typeof Deno !== 'undefined') Deno.serve((req) => handle(req));
