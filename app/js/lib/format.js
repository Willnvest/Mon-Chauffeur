// Formats et dates (fuseau de l'appareil, locale française)
export const eur = (n) =>
  new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(Number(n || 0));
export const num = (n, d = 1) =>
  new Intl.NumberFormat('fr-FR', { maximumFractionDigits: d, minimumFractionDigits: 0 }).format(Number(n || 0));

const fmt = (opts) => new Intl.DateTimeFormat('fr-FR', opts);
export const dateLong = (d) => fmt({ weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(d));
export const dateShort = (d) => !d ? '—' : fmt({ day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(d));
export const time = (d) => fmt({ hour: '2-digit', minute: '2-digit' }).format(new Date(d));
export const dateTime = (d) => fmt({ weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(d));
export const monthLabel = (d) => fmt({ month: 'long', year: 'numeric' }).format(new Date(d));

export function relativeDay(d, now = new Date()) {
  const a = startOfDay(d), b = startOfDay(now);
  const diff = Math.round((a - b) / 86400000);
  if (diff === 0) return "Aujourd'hui";
  if (diff === 1) return 'Demain';
  if (diff === -1) return 'Hier';
  return fmt({ weekday: 'long', day: 'numeric', month: 'short' }).format(new Date(d));
}

export function startOfDay(d) { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; }
export function addDays(d, n) { const x = new Date(d); x.setDate(x.getDate() + n); return x; }
export function startOfWeek(d) { const x = startOfDay(d); const wd = (x.getDay() + 6) % 7; return addDays(x, -wd); }
export function startOfMonth(d) { const x = startOfDay(d); x.setDate(1); return x; }
export function addMonths(d, n) { const x = new Date(d); x.setDate(1); x.setMonth(x.getMonth() + n); return x; }
export function isoDate(d) {
  const x = new Date(d);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
}
export function sameDay(a, b) { return isoDate(a) === isoDate(b); }

// Grille d'un mois (lundi → dimanche), 5 ou 6 semaines
export function monthGrid(d) {
  const first = startOfMonth(d);
  const start = startOfWeek(first);
  const days = [];
  for (let i = 0; i < 42; i++) {
    const day = addDays(start, i);
    if (i >= 35 && day.getMonth() !== first.getMonth()) break;
    days.push({ date: day, inMonth: day.getMonth() === first.getMonth() });
  }
  return days;
}

export function initials(first = '', last = '') {
  return ((first[0] || '') + (last[0] || '')).toUpperCase() || '?';
}

export function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export const STATUS_LABEL = { online: 'Disponible', busy: 'Occupé', offline: 'Hors ligne' };
export const BOOKING_LABEL = {
  pending: 'En attente', accepted: 'Confirmée', refused: 'Refusée', cancelled: 'Annulée',
  in_progress: 'En cours', completed: 'Terminée',
};
