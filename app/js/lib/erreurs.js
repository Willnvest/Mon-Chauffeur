// Suivi technique des erreurs (Sentry, serveurs en Europe).
// Principe : l'envoi est RECONSTRUIT à partir d'une liste autorisée. Tout ce qui n'y figure pas est écarté :
// aucun nom, e-mail, téléphone, identifiant, adresse de page, contenu d'écran ni cookie ne part.
// La bibliothèque (vendor/erreurs.min.js) n'est chargée qu'à la première erreur à signaler.
import { APP_VERSION } from '../config.js';

const DSN = 'https://ccad90924bc9f65185e68233baca388b@o4512612314447872.ingest.de.sentry.io/4512612461707344'; // clé publique : envoi seul
const SITE = 'willnvest.github.io';
const CLE_REFUS = 'suiviErreurs';
const MAX_PAR_OUVERTURE = 5;

const NATIFS = ['TypeError', 'ReferenceError', 'SyntaxError', 'RangeError', 'URIError', 'EvalError'];
// Situations normales, qui ne sont pas des bugs : réseau absent, session finie, mauvais mot de passe…
const NORMAL = /Pas de connexion|hors connexion|injoignable|Failed to fetch|NetworkError|Load failed|network error|dynamically imported module|Importing a module script|Session expirée|JWT expired|Connexion requise|mot de passe|Invalid login|Trop de tentatives|rate limit|Confirmez votre adresse|introuvable|ne fait plus partie|ResizeObserver loop|^Script error/i;
// Erreurs techniques de la base : seuls ces libellés et les noms de tables ou de colonnes peuvent partir.
const TECHNIQUES = [
  /permission denied for (?:table|view|function|schema|sequence) \w+/i,
  /(?:relation|column|function|type|schema) "?[\w.]+"?(?:\([\w, ]*\))? does not exist/i,
  /new row violates row-level security policy for table "\w+"/i,
  /violates (?:foreign key|unique|check|not-null|exclusion) constraint(?: "\w+")?/i,
  /null value in column "\w+" of relation "\w+"/i,
  /Could not find the (?:table|function|'\w+' column)/i,
  /infinite recursion detected in policy for relation "\w+"/i,
  /invalid input syntax for type \w+/i,
  /canceling statement due to statement timeout/i, /deadlock detected/i, /schema cache/i,
  /Bibliothèque Supabase indisponible/,
];

let ecran = '(démarrage)', envoyes = 0, chargement = null;
const deja = new Set();

export const refuse = () => { try { return localStorage.getItem(CLE_REFUS) === 'non'; } catch { return false; } };
export const choisir = (accepte) => { try { accepte ? localStorage.removeItem(CLE_REFUS) : localStorage.setItem(CLE_REFUS, 'non'); } catch {} };
/** Modèle d'écran uniquement, par exemple « /chauffeur/client/:id » : jamais l'adresse réelle */
export const noterEcran = (modele) => { ecran = modele; };

const reglages = () => window.__VTC_ERREURS__ || (location.hostname === SITE ? { dsn: DSN, environment: 'production' } : null); // __VTC_ERREURS__ : tests

/** Message sans donnée : libellé technique connu, ou message du navigateur débarrassé des valeurs citées */
export function nettoyer(type, message) {
  const m = String(message || '');
  for (const re of TECHNIQUES) { const t = re.exec(m); if (t) return t[0]; }
  if (!NATIFS.includes(type)) return '(message masqué)';
  return m.slice(0, 300)
    .replace(/"[^"]*"?|«[^»]*»?|`[^`]*`?|“[^”]*”?/g, '"…"')
    // entre apostrophes, on ne garde que les noms tirés du code (propriété lue, objet construit), jamais une valeur
    .replace(/(reading |setting |property |evaluating |construct |execute )?(?<!\w)'([^']*)'?/g, (_, avant = '', v) => avant + (avant && /^[A-Za-z_$][\w$.]{0,59}$/.test(v) ? `'${v}'` : "'…'"))
    .replace(/(operator to search for .*? in )[\s\S]*/, '$1…')
    .replace(/\S*(?:@|:\/\/|eyJ)\S*/g, '…')
    .replace(/\+?\d[\d .\-/:]{3,}\d/g, '…')
    .replace(/[0-9a-f]{8}-[0-9a-f-]{20,}/gi, '…');
}

/** Faut-il signaler cette erreur ? « certaine » : l'écran a planté ; sinon, seulement un bug avéré (pas une saisie incorrecte) */
export function aSignaler(err, certaine = false) {
  const type = err?.name, m = String(err?.message ?? err ?? '');
  if (['AbortError', 'NotAllowedError'].includes(type) || NORMAL.test(m)) return false;
  return certaine || NATIFS.includes(type) || TECHNIQUES.some((re) => re.test(m));
}

const fichier = (f, base) => {
  const propre = String(f || '').split(/[?#]/)[0];
  return propre.startsWith(base) ? 'app:///' + propre.slice(base.length) : null;
};

/** Reconstruit l'envoi à partir de la liste autorisée. Renvoie null s'il ne concerne pas notre code. */
export function construire(evt, { base, modele, agent }) {
  const ex = (evt.exception?.values || []).slice(-1)[0];
  if (!ex) return null;
  const type = /^[A-Za-z]{1,40}$/.test(ex.type || '') ? ex.type : 'Error';
  const brutes = ex.stacktrace?.frames || [];
  const frames = brutes.map((f) => ({ f, nom: fichier(f.filename, base) })).filter((x) => x.nom).map(({ f, nom }) => ({
    filename: nom, function: /^[\w$.<> ?]{1,80}$/.test(f.function || '') ? f.function : '?', lineno: f.lineno, colno: f.colno, in_app: !nom.includes('/vendor/'),
  }));
  if (brutes.length && !frames.length) return null; // extension du navigateur ou autre script étranger
  return {
    event_id: evt.event_id, timestamp: evt.timestamp, platform: 'javascript', level: 'error',
    release: evt.release, environment: evt.environment, transaction: modele, tags: { ecran: modele },
    sdk: { name: 'sentry.javascript.browser', version: evt.sdk?.version, settings: { infer_ip: 'never' } },
    request: { headers: { 'User-Agent': agent } },
    exception: { values: [{ type, value: nettoyer(type, ex.value), stacktrace: { frames }, mechanism: { type: 'generic', handled: !!ex.mechanism?.handled } }] },
  };
}

function charger(r) {
  return (chargement ||= new Promise((ok, ko) => {
    const s = document.createElement('script');
    s.src = 'vendor/erreurs.min.js'; s.onload = ok; s.onerror = ko;
    document.head.appendChild(s);
  }).then(() => {
    const base = new URL('.', document.baseURI).href.split(/[?#]/)[0];
    window.Sentry.init({
      dsn: r.dsn, environment: r.environment || 'test', release: 'mon-chauffeur@' + APP_VERSION,
      defaultIntegrations: false, integrations: [], maxBreadcrumbs: 0, sendClientReports: false, attachStacktrace: false,
      dataCollection: { userInfo: false, cookies: false, httpHeaders: { request: false, response: false }, httpBodies: [], urlQueryParams: false },
      beforeSend: (evt, hint) => (refuse() ? null : construire(evt, { base, modele: hint?.data?.modele || '(inconnu)', agent: navigator.userAgent })),
    });
  }).catch((e) => { chargement = null; throw e; }));
}

/** Signale une erreur. Ne lève jamais d'exception et ne bloque jamais l'application. */
export async function signaler(err, { certaine = false } = {}) {
  try {
    const r = reglages();
    if (!r || refuse() || !navigator.onLine || envoyes >= MAX_PAR_OUVERTURE || !aSignaler(err, certaine)) return;
    const modele = ecran;
    const cle = [err?.name, String(err?.message ?? err), modele].join('|');
    if (deja.has(cle)) return;
    deja.add(cle); envoyes++;
    await charger(r);
    // une erreur qui n'est pas un objet Error pourrait contenir n'importe quoi : on n'en garde que le fait
    const e = err instanceof Error ? err : Object.assign(new Error('(message masqué)'), { name: 'ErreurInconnue' });
    window.Sentry.captureException(e, { data: { modele }, mechanism: { type: 'generic', handled: !certaine } });
  } catch { /* le suivi ne doit jamais gêner l'application */ }
}

/** Erreurs que le code n'a pas prévues */
export function surveiller() {
  window.addEventListener('error', (e) => { if (e.error) signaler(e.error, { certaine: true }); });
  window.addEventListener('unhandledrejection', (e) => signaler(e.reason, { certaine: true }));
}
