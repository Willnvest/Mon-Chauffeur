// Point d'entrée : session, routage, temps réel, notifications
import { createBackend } from './backend.js';
import { toast, mount, spinner } from './ui.js';
import * as auth from './views/auth.js';
import * as driver from './views/driver.js';
import * as client from './views/client.js';
import * as shared from './views/shared.js';
import * as billing from './views/billing.js';
import * as finance from './views/finance.js';
import * as planning from './views/planning.js';
import * as admin from './views/admin.js';
import * as documents from './views/documents.js';
import * as slip from './views/slip.js';
import * as safety from './views/safety.js';
import * as pro from './views/pro.js';
import * as legal from './views/legal.js';
import * as subscription from './views/subscription.js';
import { ownerInitPush, ensurePush, pushActive } from './lib/push.js';
import { initInstall } from './lib/install.js';
import { noterEcran, signaler, surveiller } from './lib/erreurs.js';
import { detectNative, isNativeAndroid } from './lib/native.js';

surveiller();
const root = document.getElementById('app');
const state = { api: null, session: null, profile: null, driver: null, admin: null, badges: {}, unsub: [] };

const ROUTES = [
  // public
  ['/', auth.welcome, null], ['/connexion', auth.login, null], ['/inscription', auth.signup, null],
  ['/mot-de-passe', auth.forgot, null], ['/nouveau-mot-de-passe', auth.newPassword, 'any'],
  ['/d/:code', auth.driverCardPublic, null], ['/confidentialite', legal.privacy, null], ['/cgu', legal.cgu, null], ['/mentions-legales', legal.mentions, null],
  // chauffeur
  ['/chauffeur/accueil', driver.home, 'driver'], ['/chauffeur/planning', planning.driverPlanning, 'driver'],
  ['/chauffeur/clients', driver.clients, 'driver'], ['/chauffeur/client/:id', driver.clientProfile, 'driver'],
  ['/chauffeur/demande/:id', driver.request, 'driver'], ['/chauffeur/messages', shared.conversations, 'driver'],
  ['/chauffeur/plus', driver.more, 'driver'], ['/chauffeur/profil', driver.editProfile, 'driver'],
  ['/chauffeur/legal', driver.editLegal, 'driver'], ['/chauffeur/carte', driver.card, 'driver'],
  ['/chauffeur/finances', finance.dashboard, 'driver'], ['/chauffeur/depenses', finance.entries, 'driver'],
  ['/chauffeur/factures', billing.list, 'driver'], ['/chauffeur/facture/:id', billing.editor, 'driver'],
  ['/chauffeur/sauvegarde', shared.backup, 'driver'], ['/chauffeur/courses', driver.history, 'driver'],
  // client
  ['/client/chauffeurs', client.drivers, 'client'], ['/client/chauffeur/:id', client.driverProfile, 'client'],
  ['/client/reserver/:id', client.book, 'client'], ['/client/trajets', client.trips, 'client'],
  ['/client/trajet/:id', client.trip, 'client'], ['/client/messages', shared.conversations, 'client'],
  ['/client/profil', client.profile, 'client'], ['/client/ajouter', client.addDriver, 'client'],
  ['/client/facture/:id', billing.view, 'client'], ['/client/sauvegarde', shared.backup, 'client'],
  ['/application-android', driver.androidApp, 'driver'], ['/chauffeur/tarifs', pro.pricingGrid, 'driver'], ['/chauffeur/devis', pro.quotes, 'driver'], ['/chauffeur/devis/:id', pro.quoteEditor, 'driver'],
  ['/chauffeur/fidelite', pro.loyalty, 'driver'], ['/chauffeur/abonnement', subscription.subscription, 'driver'], ['/chauffeur/page-pro', pro.proPageSettings, 'driver'], ['/client/devis/:id', pro.clientQuote, 'client'],
  ['/chauffeur/documents', documents.driverDocuments, 'driver'], ['/chauffeur/bon/:id', slip.driverSlip, 'driver'],
  // commun
  ['/chat/:client/:driver', shared.chat, 'any'], ['/securite', safety.safetyHome, 'any'], ['/compte-suspendu', documents.suspended, 'any'],
  // administration (uniquement pour les comptes inscrits comme administrateurs ; chaque écran vérifie sa permission)
  ['/admin', admin.home, 'admin'], ['/admin/comptes', admin.accounts, 'admin'], ['/admin/compte/:id', admin.account, 'admin'],
  ['/admin/documents', admin.documents, 'admin'], ['/admin/services', admin.services, 'admin'],
  ['/admin/tarifs', admin.pricing, 'admin'], ['/admin/admins', admin.admins, 'admin'],
  ['/admin/journal', admin.journal, 'admin'], ['/admin/parametres', admin.settings, 'admin'],
  ['/admin/incidents', admin.incidents, 'admin'], ['/admin/incident/:id', admin.incident, 'admin'],
];

function match(path) {
  for (const [pattern, view, guard] of ROUTES) {
    const p = pattern.split('/'), a = path.split('/');
    if (p.length !== a.length) continue;
    const params = {};
    if (p.every((seg, i) => (seg.startsWith(':') ? ((params[seg.slice(1)] = decodeURIComponent(a[i])), true) : seg === a[i]))) {
      return { view, guard, params, pattern };
    }
  }
  return null;
}

export const home = () => (state.profile?.role === 'driver' ? '/chauffeur/accueil' : '/client/chauffeurs');
export function go(path, replace = false) {
  if (replace) history.replaceState(null, '', '#' + path); else location.hash = path;
  if (replace) render();
}

let renderSeq = 0, cleanup = null;
async function render() {
  const seq = ++renderSeq;
  const [path, qs] = (location.hash.slice(1) || '/').split('?');
  const query = Object.fromEntries(new URLSearchParams(qs || ''));
  const m = match(path);
  if (!m) return go(state.profile ? home() : '/', true);
  if (m.guard && !state.profile) {
    sessionStorage.setItem('afterLogin', location.hash.slice(1));
    return go('/connexion', true);
  }
  if (m.guard && state.profile.suspended_at && path !== '/compte-suspendu') return go('/compte-suspendu', true);
  if (m.guard === 'admin' && !state.admin) return go(home(), true);
  if (m.guard && !['any', 'admin'].includes(m.guard) && m.guard !== state.profile.role) return go(home(), true);
  if (!m.guard && state.profile && ['/', '/connexion', '/inscription'].includes(path)) return go(home(), true);

  if (cleanup) { try { cleanup(); } catch {} cleanup = null; }
  noterEcran(m.pattern);
  // Chaque écran reçoit son propre conteneur : si une action lente se termine après un
  // changement d'écran, elle écrit dans un conteneur détaché, invisible, sans écraser le nouvel écran.
  const view = document.createElement('div');
  view.className = 'view';
  root.replaceChildren(view);
  mount(view, spinner());
  window.scrollTo(0, 0);
  const ctx = {
    api: state.api, state, root: view, params: m.params, query, go, home,
    refreshBadges, reloadProfile, isCurrent: () => seq === renderSeq,
  };
  try {
    const c = await m.view(ctx);
    if (seq === renderSeq) cleanup = typeof c === 'function' ? c : null;
    else if (typeof c === 'function') c();
  } catch (err) {
    console.error(err); signaler(err, { certaine: true });
    if (seq === renderSeq) mount(view, `<div class="screen no-tabs"><div class="card"><h2>Oups</h2><p class="muted">${String(err.message || err).replace(/</g, '&lt;')}</p><button class="btn" data-reload>Réessayer</button></div></div>`);
  }
}

// Bouton « retour » et bouton « Réessayer » (pas de code dans le HTML : politique de sécurité CSP)
document.addEventListener('click', (e) => {
  if (e.target.closest('[data-reload]')) { location.reload(); return; }
  if (e.target.closest('[data-back]')) { e.preventDefault(); history.length > 1 ? history.back() : go(home()); }
});

async function reloadProfile() {
  state.profile = await state.api.getMyProfile();
  if (state.profile.suspended_at) { state.driver = null; state.admin = null; return; }
  state.driver = state.profile.role === 'driver' ? await state.api.getMyDriver() : null;
  state.admin = await state.api.myAdmin().catch(() => null);
}

async function refreshBadges() {
  if (!state.profile) return;
  try {
    const msgs = await state.api.listRecentMessages();
    const unread = msgs.filter((m) => m.sender_id !== state.profile.id && !m.read_at).length;
    state.badges.messages = unread || 0;
    if (state.profile.role === 'driver') {
      const pend = await state.api.listBookings({ status: ['pending'] });
      state.badges.accueil = pend.length || 0;
    }
    document.querySelectorAll('.tabbar a').forEach((a) => {
      const key = a.getAttribute('href').split('/').pop();
      let b = a.querySelector('.badge');
      const n = state.badges[key];
      if (n) { if (!b) { b = document.createElement('i'); b.className = 'badge'; a.appendChild(b); } b.textContent = n; }
      else if (b) b.remove();
    });
    if ('setAppBadge' in navigator) {
      const total = (state.badges.messages || 0) + (state.badges.accueil || 0);
      total ? navigator.setAppBadge(total).catch(() => {}) : navigator.clearAppBadge?.().catch(() => {});
    }
  } catch (e) { console.warn(e); }
}

function notify(title, body, hash) {
  const inChat = location.hash.startsWith('#/chat/');
  if (document.visibilityState === 'visible') {
    if (!inChat) toast(`${title} — ${body}`);
    return;
  }
  if (pushActive()) return; // la notification push arrive déjà (même étiquette), même application fermée
  if ('Notification' in window && Notification.permission === 'granted') {
    navigator.serviceWorker?.ready.then((reg) => reg.showNotification(title, { body, tag: hash, data: { hash }, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png' }))
      .catch(() => new Notification(title, { body }));
  }
}

function startRealtime() {
  state.unsub.forEach((u) => u()); state.unsub = [];
  const me = state.profile.id;
  const col = state.profile.role === 'driver' ? 'driver_id' : 'client_id';
  state.unsub.push(state.api.subscribe('msg', 'messages', `${col}=eq.${me}`, (p) => {
    window.dispatchEvent(new CustomEvent('vtc:messages', { detail: p }));
    if (p.eventType === 'INSERT' && p.new.sender_id !== me) {
      notify('Nouveau message', p.new.body.slice(0, 80), `/chat/${p.new.client_id}/${p.new.driver_id}`);
    }
    refreshBadges();
  }));
  state.unsub.push(state.api.subscribe('bk', 'bookings', `${col}=eq.${me}`, (p) => {
    window.dispatchEvent(new CustomEvent('vtc:bookings', { detail: p }));
    const b = p.new || {};
    if (state.profile.role === 'driver' && p.eventType === 'INSERT') notify('Nouvelle demande de course', b.pickup_address || '', `/chauffeur/demande/${b.id}`);
    if (state.profile.role === 'client' && p.eventType === 'UPDATE' && p.old?.status !== b.status) {
      const txt = { accepted: 'Votre course est confirmée', refused: 'Votre demande a été refusée', cancelled: 'Votre course a été annulée', in_progress: 'Votre chauffeur a démarré la course', completed: 'Course terminée' }[b.status];
      if (txt) notify(txt, b.pickup_address || '', `/client/trajet/${b.id}`);
    }
    refreshBadges();
  }));
  if (state.profile.role === 'client') {
    state.unsub.push(state.api.subscribe('drv', 'drivers', null, (p) => window.dispatchEvent(new CustomEvent('vtc:drivers', { detail: p }))));
  }
}

async function afterLogin() {
  await reloadProfile();
  if (state.profile.suspended_at) return; // aucune donnée chargée pour un compte suspendu
  // QR code scanné avant la création du compte : on ajoute le chauffeur automatiquement
  const pending = localStorage.getItem('pendingDriverCode');
  if (pending && state.profile.role === 'client') {
    try {
      const id = await state.api.addDriverByCode(pending);
      localStorage.removeItem('pendingDriverCode');
      toast('Chauffeur ajouté à vos contacts');
      sessionStorage.setItem('afterLogin', `/client/chauffeur/${id}`);
    } catch (e) { toast(e.message, true); }
  }
  startRealtime();
  refreshBadges();
  setupPush();
}

// Notifications push : mise en service (administrateur principal) puis inscription de cet appareil
async function setupPush() {
  try {
    if (state.admin?.is_owner) await ownerInitPush(state.api);
    await ensurePush(state.api);
  } catch (e) { console.warn('Notifications push :', e); }
}

async function boot() {
  try {
    state.api = await (window.__VTC_BACKEND__ ? window.__VTC_BACKEND__() : createBackend());
  } catch (e) {
    signaler(e, { certaine: true });
    mount(root, `<div class="screen no-tabs"><div class="card"><h2>Connexion impossible</h2><p class="muted">Vérifiez votre connexion Internet puis réessayez.</p><button class="btn" data-reload>Réessayer</button></div></div>`);
    return;
  }
  let loginPromise = null;
  const ensureLogin = () => (loginPromise ||= afterLogin().catch(async (e) => {
    console.error(e); signaler(e); loginPromise = null; state.profile = null;
    // On affiche la cause au lieu de revenir silencieusement à l'accueil
    setTimeout(() => toast(`Connexion impossible : ${e.message || e}`, true), 300);
    await state.api.signOut(); throw e;
  }));
  const fromEmailLink = /(^#|#|&)(access_token|error_description)=/.test(location.hash);
  const session = fromEmailLink ? null : await state.api.getSession();
  if (session) { try { await ensureLogin(); } catch {} }

  // Changement de compte sans déconnexion (lien de confirmation d'un autre compte) : on repart de zéro
  const resetUser = () => {
    loginPromise = null;
    state.profile = null; state.driver = null; state.admin = null; state.unsub.forEach((u) => u()); state.unsub = [];
  };
  state.api.onAuthChange(async (event, session) => {
    if (event === 'SIGNED_IN' && state.profile && session?.user?.id && session.user.id !== state.profile.id) resetUser();
    if (event === 'SIGNED_IN') {
      const wasPublic = !state.profile;
      try { await ensureLogin(); } catch { return; }
      const path = (location.hash.slice(1) || '/').split('?')[0];
      if (wasPublic && (['/', '/connexion', '/inscription'].includes(path) || path.startsWith('/d/'))) {
        const next = sessionStorage.getItem('afterLogin'); sessionStorage.removeItem('afterLogin');
        go(next && !next.startsWith('/connexion') ? next : home(), true);
      }
    } else if (event === 'SIGNED_OUT') {
      loginPromise = null;
      state.profile = null; state.driver = null; state.admin = null; state.unsub.forEach((u) => u()); state.unsub = [];
      go('/', true);
    } else if (event === 'PASSWORD_RECOVERY') {
      go('/nouveau-mot-de-passe', true);
    }
  });
  const authFragment = () => /(^#|#|&)(access_token|error_description)=/.test(location.hash);
  const handleAuthFragment = async () => {
    const frag = location.hash;
    history.replaceState(null, '', location.pathname + location.search + '#/');
    if (/access_token=/.test(frag)) resetUser(); // le lien concerne peut-être un autre compte que celui ouvert
    const r = await state.api.consumeAuthFragment(frag).catch((e) => ({ error: e.message }));
    if (!r) return render();
    if (r.error) { toast(/expired|invalid/i.test(r.error) ? 'Ce lien a expiré ou a déjà servi : connectez-vous ou demandez un nouveau lien' : r.error, true); return go('/connexion', true); }
    try { await ensureLogin(); } catch { return; }
    if (r.type === 'recovery') return go('/nouveau-mot-de-passe', true);
    toast(r.type === 'signup' ? 'Adresse e-mail confirmée — bienvenue !' : 'Connexion réussie');
    go(home(), true);
  };
  window.addEventListener('hashchange', () => (authFragment() ? handleAuthFragment() : render()));
  if (fromEmailLink) await handleAuthFragment();
  // Retour du réseau ou de l'application après une pause : les écrans rechargent ce qu'ils ont pu manquer
  let hiddenAt = 0;
  const resync = () => { if (!state.profile) return; refreshBadges(); window.dispatchEvent(new CustomEvent('vtc:resync')); window.dispatchEvent(new CustomEvent('vtc:bookings', { detail: { resync: true } })); };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); return; }
    if (Date.now() - hiddenAt > 15000) resync(); else refreshBadges();
  });
  const netBanner = () => {
    let b = document.getElementById('offline');
    if (navigator.onLine) { b?.remove(); return; }
    if (!b) { b = document.createElement('div'); b.id = 'offline'; b.className = 'offline-banner'; b.textContent = 'Hors connexion — les envois reprendront au retour du réseau'; document.body.appendChild(b); }
  };
  window.addEventListener('offline', netBanner);
  window.addEventListener('online', () => { netBanner(); resync(); });
  netBanner();
  render();
}

// Service worker : fonctionnement hors ligne de l'interface et mises à jour automatiques
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').then((reg) => {
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w?.addEventListener('statechange', () => {
        if (w.state === 'installed' && navigator.serviceWorker.controller) toast('Mise à jour installée — elle sera active au prochain lancement');
      });
    });
  }).catch(() => {});
  navigator.serviceWorker.addEventListener('message', (e) => { if (e.data?.hash) location.hash = e.data.hash; });
}

detectNative();
if (!isNativeAndroid()) initInstall();
boot();
