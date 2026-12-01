// Produit des notifications chiffrées avec la fonction réelle, pour relecture indépendante en Python
import { encryptPayload, vapidHeader, handle } from '../../supabase/functions/notifications/index.ts';
import { readFileSync, writeFileSync } from 'fs';
const sub = JSON.parse(readFileSync('/tmp/push_sub.json'));
const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']);
const jwk = await crypto.subtle.exportKey('jwk', kp.privateKey);
const pub = Buffer.from(await crypto.subtle.exportKey('raw', kp.publicKey)).toString('base64url');
const vapid = { public_key: pub, private_jwk: jwk, subject: 'mailto:test@exemple.fr' };
const msg = JSON.stringify({ title: 'Nouvelle demande de course', body: 'Léa Martin — 12 rue de Rivoli 🚗', hash: '/chauffeur/demande/1' });
const body = await encryptPayload(sub.p256dh, sub.auth, msg);
const auth = await vapidHeader('https://fcm.googleapis.com/fcm/send/abc', vapid);
// Appel complet de la fonction avec un faux réseau
const calls = [];
const fakeFetch = async (url, init) => { calls.push({ url, init }); return new Response('', { status: url.includes('expire') ? 410 : 201 }); };
const req = (j) => new Request('https://x/functions/v1/notifications', { method: 'POST', body: JSON.stringify(j) });
const ok = [{ endpoint: 'https://fcm.googleapis.com/fcm/send/abc', ...sub }, { endpoint: 'https://web.push.apple.com/expire', ...sub }, { endpoint: 'https://pirate.example.com/x', ...sub }];
const r = await (await handle(req({ vapid, payload: { title: 't' }, subscriptions: ok }), fakeFetch)).json();
const bad = (await handle(req({ payload: {} }), fakeFetch)).status;
writeFileSync('/tmp/push_out.json', JSON.stringify({ body: Buffer.from(body).toString('base64'), auth, pub, msg, results: r.results, bad, calls: calls.map((c) => ({ url: c.url, headers: c.init.headers })) }));
