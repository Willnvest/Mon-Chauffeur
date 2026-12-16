// Petits outils d'interface (sans framework)
import { escapeHtml, initials } from './lib/format.js';
import { signaler, refuse, choisir } from './lib/erreurs.js';

const RAW = Symbol('raw');
export const raw = (s) => ({ [RAW]: true, s: String(s ?? '') });
const val = (v) => (v == null || v === false ? '' : Array.isArray(v) ? v.map(val).join('') : v[RAW] ? v.s : escapeHtml(v));
/** Gabarit HTML sûr : toutes les valeurs sont échappées, sauf raw() et les sous-gabarits */
export function h(strings, ...values) {
  let out = strings[0];
  values.forEach((v, i) => { out += val(v) + strings[i + 1]; });
  return raw(out);
}

export function mount(root, tpl) { root.innerHTML = tpl[RAW] ? tpl.s : String(tpl); }

export function toast(msg, error = false) {
  document.querySelectorAll('.toast').forEach((t) => t.remove());
  const el = document.createElement('div');
  el.className = 'toast' + (error ? ' err' : '');
  el.setAttribute('role', 'status');
  el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), error ? 4500 : 2600);
}

/** Interrupteur « rapports d'erreur » (Mes données, Confidentialité) : le choix reste sur cet appareil */
export const reglageErreurs = () => h`<label class="row small" style="gap:8px;margin:8px 0"><input type="checkbox" class="switch" data-suivi-erreurs ${refuse() ? '' : raw('checked')} aria-label="Envoyer les rapports d'erreur"> Envoyer les rapports d'erreur</label>`;
document.addEventListener('change', (e) => {
  if (!e.target.matches?.('[data-suivi-erreurs]')) return;
  choisir(e.target.checked);
  toast(e.target.checked ? 'Rapports d\'erreur activés' : 'Rapports d\'erreur désactivés sur cet appareil');
});

/** Feuille modale en bas d'écran. Renvoie { el, close } */
export function sheet(tpl, { onClose } = {}) {
  const back = document.createElement('div');
  back.className = 'modal-back';
  back.innerHTML = `<div class="sheet" role="dialog" aria-modal="true"><div class="grab"></div>${tpl[RAW] ? tpl.s : tpl}</div>`;
  const close = () => { back.remove(); onClose && onClose(); };
  back.addEventListener('click', (e) => { if (e.target === back || e.target.closest('[data-close]')) close(); });
  document.body.appendChild(back);
  return { el: back.querySelector('.sheet'), close };
}

export function confirmSheet(title, text, { ok = 'Confirmer', danger = false } = {}) {
  return new Promise((resolve) => {
    let answered = false;
    const s = sheet(h`<h2>${title}</h2><p class="muted">${text}</p>
      <div class="btn-row" style="margin-top:18px"><button class="btn ghost" data-close>Annuler</button>
      <button class="btn ${danger ? 'danger' : ''}" data-ok>${ok}</button></div>`, { onClose: () => !answered && resolve(false) });
    s.el.querySelector('[data-ok]').onclick = () => { answered = true; s.close(); resolve(true); };
  });
}

/** Exécute une action asynchrone en désactivant le bouton et en affichant l'erreur éventuelle */
export async function busy(btn, fn) {
  if (btn?.disabled) return;
  const label = btn?.innerHTML;
  if (btn) { btn.disabled = true; btn.innerHTML = '…'; }
  try { return await fn(); }
  catch (err) { console.warn(err); signaler(err); toast(err.message || 'Une erreur est survenue', true); return undefined; }
  finally { if (btn && btn.isConnected) { btn.disabled = false; btn.innerHTML = label; } }
}

export function formData(form) {
  const o = {};
  new FormData(form).forEach((v, k) => { o[k] = typeof v === 'string' ? v.trim() : v; });
  return o;
}

export function toneOf(id = '') { let n = 0; for (const c of String(id)) n = (n + c.charCodeAt(0)) % 6; return 'tone-' + n; }

export function avatar(p, { size = '', status = null } = {}) {
  if (!p) return h`<div class="avatar ${size}">?</div>`;
  const dot = status ? h`<i class="dot ${status}"></i>` : '';
  if (p.avatar_url) return h`<div class="avatar ${size}"><img src="${p.avatar_url}" alt="" loading="lazy">${dot}</div>`;
  return h`<div class="avatar ${size} ${toneOf(p.id)}">${initials(p.first_name, p.last_name)}${dot}</div>`;
}

export const fullName = (p) => (p ? `${p.first_name || ''} ${p.last_name || ''}`.trim() || 'Sans nom' : '—');
export const shortName = (p) => (p ? `${p.first_name || ''} ${(p.last_name || '').slice(0, 1)}${p.last_name ? '.' : ''}`.trim() : '—');

const ICONS = {
  home: '<path d="M3 11.5 12 4l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.6-3.6 3.3-6 6.5-6s5.9 2.4 6.5 6"/><circle cx="17" cy="9" r="2.6"/><path d="M16 14.2c2.9-.2 5 1.8 5.5 4.8"/>',
  chat: '<path d="M4 5h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9l-5 4v-4H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  car: '<path d="M5 16V11l2-5h10l2 5v5M3 16h18v3H3z"/><circle cx="7.5" cy="16" r="1.2"/><circle cx="16.5" cy="16" r="1.2"/>',
  route: '<circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="6" r="2.5"/><path d="M8.5 18H15a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h6.5"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c.8-4.2 4-7 8-7s7.2 2.8 8 7"/>',
  back: '<path d="M15 5l-7 7 7 7"/>',
  send: '<path d="M4 12 20 4l-6 16-3-7z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  qr: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM18 18h3v3h-3z"/>',
  phone: '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a1 1 0 0 1-1 1A17 17 0 0 1 4 5a1 1 0 0 1 1-1z"/>',
  star: '<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/>',
  euro: '<path d="M18 6.5A7 7 0 0 0 7 12a7 7 0 0 0 11 5.5M4 10h9M4 14h9"/>',
  doc: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4M9 12h6M9 16h6"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
  share: '<path d="M12 3v12M7 8l5-5 5 5M5 14v6h14v-6"/>',
  download: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/>',
  logout: '<path d="M14 4h5a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-5M10 8l-4 4 4 4M6 12h10"/>',
  shield: '<path d="M12 3 5 6v6c0 4.5 3 7.6 7 9 4-1.4 7-4.5 7-9V6z"/>',
};
export function icon(name, size = 22) {
  return raw(`<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`);
}

export function tabbar(role, active, badges = {}) {
  const tabs = role === 'driver'
    ? [['accueil', 'Accueil', 'home'], ['planning', 'Planning', 'calendar'], ['clients', 'Clients', 'users'], ['messages', 'Messages', 'chat'], ['plus', 'Plus', 'menu']]
    : [['chauffeurs', 'Chauffeurs', 'car'], ['trajets', 'Trajets', 'route'], ['messages', 'Messages', 'chat'], ['profil', 'Profil', 'user']];
  const base = role === 'driver' ? '#/chauffeur/' : '#/client/';
  return h`<nav class="tabbar" aria-label="Navigation principale">${tabs.map(([k, label, ic]) => h`
    <a href="${base + k}" class="${active === k ? 'on' : ''}" ${active === k ? raw('aria-current="page"') : ''}>${icon(ic)}<span>${label}</span>
    ${badges[k] ? h`<i class="badge">${badges[k]}</i>` : ''}</a>`)}</nav>`;
}

export function topbar(title, { back = true, right = '' } = {}) {
  return h`<div class="topbar">${back ? h`<button class="icon-btn" data-back aria-label="Retour">${icon('back')}</button>` : ''}
    <h2>${title}</h2>${right}</div>`;
}

export function empty(ico, title, text = '') {
  return h`<div class="empty"><div class="ico">${ico}</div><h3>${title}</h3>${text ? h`<p class="small">${text}</p>` : ''}</div>`;
}

export const spinner = () => h`<div class="spinner" aria-label="Chargement"></div>`;

export function download(filename, content, type) {
  const blob = content instanceof Blob ? content : new Blob([content], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

/** Partage natif si disponible, sinon copie dans le presse-papiers */
export async function shareOrCopy({ title, text, url, files }) {
  try {
    if (files && navigator.canShare?.({ files })) { await navigator.share({ title, text, files }); return 'shared'; }
    if (navigator.share) { await navigator.share({ title, text, url }); return 'shared'; }
  } catch (e) { if (e.name === 'AbortError') return 'cancel'; }
  try { await navigator.clipboard.writeText(url || text); toast('Lien copié'); return 'copied'; }
  catch { prompt('Copiez ce lien :', url || text); return 'prompt'; }
}

/** Réduit une photo avant envoi (gain de données et de stockage gratuit) */
export function resizeImage(file, max = 1024, quality = 0.82) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      c.toBlob((b) => (b ? resolve(new File([b], 'photo.jpg', { type: 'image/jpeg' })) : reject(new Error('Image illisible'))), 'image/jpeg', quality);
      URL.revokeObjectURL(img.src);
    };
    img.onerror = () => reject(new Error('Image illisible'));
    img.src = URL.createObjectURL(file);
  });
}
