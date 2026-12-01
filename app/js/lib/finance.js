// Calculs financiers transparents (côté appareil, à partir des données brutes)
import { isoDate, startOfWeek, startOfMonth, addDays } from './format.js';

const r2 = (n) => Math.round(n * 100) / 100;

/**
 * Agrège courses (application), recettes hors application et dépenses sur une période.
 * @param {{bookings:any[], revenues:any[], expenses:any[], statusLog?:any[]}} data
 * @param {Date} from  début inclus
 * @param {Date} to    fin exclue
 */
export function summarize({ bookings = [], revenues = [], expenses = [], statusLog = [] }, from, to, now = new Date()) {
  const inRange = (d) => { const t = new Date(d); return t >= from && t < to; };
  const done = bookings.filter((b) => b.status === 'completed' && b.completed_at && inRange(b.completed_at));
  const rev = revenues.filter((r) => inRange(r.earned_on + 'T12:00:00'));
  const exp = expenses.filter((e) => inRange(e.spent_on + 'T12:00:00'));

  const revenueApp = r2(done.reduce((s, b) => s + Number(b.price || 0), 0));
  const revenueOther = r2(rev.reduce((s, r) => s + Number(r.amount_ttc || 0), 0));
  const expensesTotal = r2(exp.reduce((s, e) => s + Number(e.amount_ttc || 0), 0));
  const rideMinutes = done
    .filter((b) => b.started_at)
    .map((b) => (new Date(b.completed_at) - new Date(b.started_at)) / 60000)
    .filter((m) => m >= 0);
  const onlineHours = r2(onlineHoursFromLog(statusLog, from, to, now) + rev.reduce((s, r) => s + Number(r.hours || 0), 0));
  const rides = done.length + rev.reduce((s, r) => s + Number(r.rides_count || 0), 0);
  const revenueTotal = r2(revenueApp + revenueOther);
  const profit = r2(revenueTotal - expensesTotal);

  return {
    rides,
    ridesApp: done.length,
    revenueApp,
    revenueOther,
    revenueTotal,
    expenses: expensesTotal,
    profit,
    margin: revenueTotal > 0 ? Math.round((profit / revenueTotal) * 1000) / 10 : 0,
    onlineHours,
    avgRideMinutes: rideMinutes.length ? Math.round(rideMinutes.reduce((a, b) => a + b, 0) / rideMinutes.length) : 0,
    hourlyRevenue: onlineHours > 0 ? r2(revenueTotal / onlineHours) : 0,
    expensesByCategory: exp.reduce((acc, e) => { acc[e.category] = r2((acc[e.category] || 0) + Number(e.amount_ttc)); return acc; }, {}),
  };
}

/** Heures « en ligne » ou « occupé » d'après le journal des statuts */
export function onlineHoursFromLog(log, from, to, now = new Date()) {
  const sorted = [...log].sort((a, b) => new Date(a.changed_at) - new Date(b.changed_at));
  let ms = 0;
  const end = Math.min(to.getTime(), now.getTime());
  for (let i = 0; i < sorted.length; i++) {
    const s = sorted[i];
    if (s.status === 'offline') continue;
    const a = Math.max(new Date(s.changed_at).getTime(), from.getTime());
    const b = Math.min(i + 1 < sorted.length ? new Date(sorted[i + 1].changed_at).getTime() : end, end);
    if (b > a) ms += b - a;
  }
  return ms / 3600000;
}

/** Série pour graphique : CA et dépenses par jour / semaine / mois */
export function series(data, from, to, unit = 'day') {
  const buckets = [];
  let cur = unit === 'month' ? startOfMonth(from) : unit === 'week' ? startOfWeek(from) : new Date(from);
  while (cur < to) {
    const next = unit === 'month' ? new Date(cur.getFullYear(), cur.getMonth() + 1, 1) : addDays(cur, unit === 'week' ? 7 : 1);
    const s = summarize(data, cur, next);
    buckets.push({ key: isoDate(cur), start: cur, revenue: s.revenueTotal, expenses: s.expenses, profit: s.profit, rides: s.rides });
    cur = next;
  }
  return buckets;
}

export const EXPENSE_CATEGORIES = {
  carburant: 'Carburant', recharge: 'Recharge électrique', entretien: 'Entretien', assurance: 'Assurance',
  peage: 'Péage', parking: 'Parking', lavage: 'Lavage', telephone: 'Téléphone', commission: 'Commissions plateformes',
  credit_leasing: 'Crédit / leasing', autre: 'Autre',
};
