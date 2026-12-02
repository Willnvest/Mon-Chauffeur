// Grille tarifaire : calcul du prix d'une course (identique sur le téléphone du chauffeur et dans les devis)
const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

/** Jours fériés en France métropolitaine (année donnée), au format AAAA-MM-JJ */
export function frenchHolidays(year) {
  // Pâques (algorithme de Meeus/Jones/Butcher)
  const a = year % 19, b = Math.floor(year / 100), c = year % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  const easter = new Date(Date.UTC(year, month - 1, day));
  const plus = (n) => new Date(easter.getTime() + n * 864e5).toISOString().slice(0, 10);
  const fixed = ['01-01', '05-01', '05-08', '07-14', '08-15', '11-01', '11-11', '12-25'].map((md) => `${year}-${md}`);
  return new Set([...fixed, plus(1), plus(39), plus(50)]); // lundi de Pâques, Ascension, lundi de Pentecôte
}

/** Heure et date à Paris (indépendant du fuseau du téléphone) */
function parisParts(date) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', weekday: 'short', hour12: false })
    .formatToParts(new Date(date)).map((x) => [x.type, x.value]));
  return { iso: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) % 24, weekday: p.weekday.replace('.', '') };
}
export const isNight = (date) => { const { hour } = parisParts(date); return hour >= 21 || hour < 6; };
export function isWeekendOrHoliday(date) {
  const { iso, weekday } = parisParts(date);
  return ['sam', 'dim'].includes(weekday) || frenchHolidays(Number(iso.slice(0, 4))).has(iso);
}

/**
 * Prix TTC estimé d'une course.
 * @param grid { base_fare, per_km, per_min, minimum_fare, night_pct, weekend_pct, extra_passenger, luggage_fee }
 * @param trip { km, minutes, at, passengers, luggage }
 * @returns { total, lines: [{ label, amount }] }
 */
export function estimate(grid, { km = 0, minutes = 0, at = new Date(), passengers = 1, luggage = 0 } = {}) {
  const g = Object.fromEntries(Object.entries(grid || {}).map(([k, v]) => [k, Number(v) || 0]));
  const lines = [];
  const add = (label, amount) => { if (amount) lines.push({ label, amount: r2(amount) }); };
  add('Prise en charge', g.base_fare);
  add(`Distance (${num(km)} km × ${eur(g.per_km)})`, Number(km) * (g.per_km || 0));
  add(`Durée (${num(minutes)} min × ${eur(g.per_min)})`, Number(minutes) * (g.per_min || 0));
  add(`Passagers au-delà de 4 (${Math.max(0, passengers - 4)})`, Math.max(0, passengers - 4) * (g.extra_passenger || 0));
  add(`Bagages au-delà de 2 (${Math.max(0, luggage - 2)})`, Math.max(0, luggage - 2) * (g.luggage_fee || 0));
  let subtotal = r2(lines.reduce((s, l) => s + l.amount, 0));
  const pct = (isNight(at) ? g.night_pct || 0 : 0) + (isWeekendOrHoliday(at) ? g.weekend_pct || 0 : 0);
  if (pct) { const m = r2((subtotal * pct) / 100); add(`Majoration ${isNight(at) ? 'nuit' : ''}${isNight(at) && isWeekendOrHoliday(at) ? ' + ' : ''}${isWeekendOrHoliday(at) ? 'week-end / férié' : ''} (+${pct} %)`, m); subtotal = r2(subtotal + m); }
  if (subtotal < (g.minimum_fare || 0)) { add('Complément au tarif minimum', g.minimum_fare - subtotal); subtotal = g.minimum_fare; }
  return { total: r2(subtotal), lines };
}
const num = (n) => Number(n).toLocaleString('fr-FR', { maximumFractionDigits: 1 });
const eur = (n) => `${Number(n || 0).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
