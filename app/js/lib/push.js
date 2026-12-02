// Notifications push : reçues même téléphone verrouillé ou application fermée (Web Push standard, gratuit).
import { SUPABASE_URL } from '../config.js';

const b64uToBytes = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
const bytesToB64u = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
let active = false;
export const pushActive = () => active;
export const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

// Administrateur principal : crée une seule fois, sur son téléphone, les clés de signature du service
export async function ownerInitPush(api) {
  if (await api.pushPublicKey()) return false;
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']);
  const jwk = await crypto.subtle.exportKey('jwk', kp.privateKey);
  const pub = bytesToB64u(await crypto.subtle.exportKey('raw', kp.publicKey));
  await api.adminInitPush(pub, { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y, d: jwk.d }, `${SUPABASE_URL}/functions/v1/notifications`);
  return true;
}

// Inscrit cet appareil (si l'autorisation est déjà donnée). Retourne true si l'appareil recevra les notifications.
export async function ensurePush(api) {
  if (!pushSupported() || Notification.permission !== 'granted') return false;
  const key = await api.pushPublicKey();
  if (!key) return false; // service pas encore mis en service par l'administrateur
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (sub && sub.options?.applicationServerKey && bytesToB64u(sub.options.applicationServerKey) !== key) { await sub.unsubscribe(); sub = null; }
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uToBytes(key) });
  const j = sub.toJSON();
  await api.pushRegister(j.endpoint, j.keys.p256dh, j.keys.auth, navigator.userAgent);
  active = true;
  return true;
}

export async function currentEndpoint() {
  if (!pushSupported()) return null;
  try { const reg = await navigator.serviceWorker.getRegistration(); return (await reg?.pushManager.getSubscription())?.endpoint || null; } catch { return null; }
}
