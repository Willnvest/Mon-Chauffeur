// Tableau de bord financier et saisie des dépenses / recettes hors application
import { h, mount, busy, toast, icon, topbar, sheet, formData, confirmSheet, empty, download } from '../ui.js';
import { eur, num, dateShort, startOfDay, addDays, startOfWeek, startOfMonth, addMonths, isoDate, monthLabel } from '../lib/format.js';
import { summarize, series, EXPENSE_CATEGORIES } from '../lib/finance.js';
import { xlsx, getJSZip } from '../lib/xlsx.js';

const PERIODS = [['jour', 'Jour'], ['semaine', 'Semaine'], ['mois', 'Mois'], ['annee', 'Année']];

function periodRange(p, ref) {
  if (p === 'jour') { const a = startOfDay(ref); return [a, addDays(a, 1)]; }
  if (p === 'semaine') { const a = startOfWeek(ref); return [a, addDays(a, 7)]; }
  if (p === 'mois') { const a = startOfMonth(ref); return [a, addMonths(a, 1)]; }
  const a = new Date(ref.getFullYear(), 0, 1); return [a, new Date(ref.getFullYear() + 1, 0, 1)];
}
function periodLabel(p, from) {
  if (p === 'jour') return from.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
  if (p === 'semaine') return `Semaine du ${from.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}`;
  if (p === 'mois') return monthLabel(from);
  return String(from.getFullYear());
}
function shift(p, ref, n) {
  if (p === 'jour') return addDays(ref, n);
  if (p === 'semaine') return addDays(ref, 7 * n);
  if (p === 'mois') return addMonths(ref, n);
  return new Date(ref.getFullYear() + n, 0, 1);
}

async function loadData(api, from, to) {
  const lastDay = isoDate(addDays(to, -1));
  const [bookings, revenues, expenses, statusLog] = await Promise.all([
    api.listCompletedBookings(from, to), api.listRevenues(isoDate(from), lastDay),
    api.listExpenses(isoDate(from), lastDay), api.statusLog(from, to),
  ]);
  return { bookings, revenues, expenses, statusLog };
}

// ---------------------------------------------------------------- Tableau de bord
export async function dashboard(ctx) {
  const { api, root } = ctx;
  let period = sessionStorage.getItem('finPeriod') || 'mois';
  let ref = new Date();

  const draw = async () => {
    const [from, to] = periodRange(period, ref);
    const data = await loadData(api, from, to);
    if (!ctx.isCurrent()) return;
    const s = summarize(data, from, to);
    const unit = period === 'annee' ? 'month' : 'day';
    const bars = period === 'jour' ? [] : series(data, from, to, unit);
    const max = Math.max(1, ...bars.map((b) => Math.max(b.revenue, b.expenses)));
    const label = (b) => (unit === 'month' ? b.start.toLocaleDateString('fr-FR', { month: 'narrow' })
      : period === 'semaine' ? b.start.toLocaleDateString('fr-FR', { weekday: 'narrow' }) : (b.start.getDate() % 5 === 1 ? b.start.getDate() : ''));
    const cats = Object.entries(s.expensesByCategory).sort((a, b) => b[1] - a[1]);

    mount(root, h`<div class="screen no-tabs">${topbar('Finances', { right: h`<button class="icon-btn" id="xl" aria-label="Exporter en Excel">${icon('download', 20)}</button>` })}
      <div class="seg">${PERIODS.map(([k, l]) => h`<button data-p="${k}" class="${period === k ? 'on' : ''}">${l}</button>`)}</div>
      <div class="row between" style="margin:12px 0"><button class="icon-btn" id="prev" aria-label="Période précédente">${icon('back')}</button>
        <b style="text-transform:capitalize">${periodLabel(period, from)}</b>
        <button class="icon-btn" id="next" aria-label="Période suivante" style="transform:rotate(180deg)">${icon('back')}</button></div>

      <div class="card dark"><div class="small" style="color:#aab3c5">Bénéfice estimé</div>
        <div class="big-price" style="color:${s.profit < 0 ? '#ff8a80' : '#fff'}">${eur(s.profit)}</div>
        <div class="small" style="color:#aab3c5">Marge ${num(s.margin)} % · ${eur(s.hourlyRevenue)} / heure en ligne</div></div>

      <div class="stats" style="margin-top:12px">
        <div class="stat"><b>${eur(s.revenueTotal)}</b><span>Chiffre d'affaires</span></div>
        <div class="stat"><b>${eur(s.expenses)}</b><span>Dépenses</span></div>
        <div class="stat"><b>${s.rides}</b><span>Courses</span></div></div>
      <div class="stats two" style="margin-top:8px">
        <div class="stat"><b>${num(s.onlineHours)} h</b><span>Heures travaillées</span></div>
        <div class="stat"><b>${s.avgRideMinutes ? s.avgRideMinutes + ' min' : '—'}</b><span>Durée moyenne d'une course</span></div></div>

      ${bars.length ? h`<div class="card" style="margin-top:12px"><b>Évolution</b>
        <div class="bars" style="gap:${bars.length > 12 ? 1 : 6}px" role="img" aria-label="Graphique du chiffre d'affaires et des dépenses">${bars.map((b) => h`<div class="b" title="${dateShort(b.start)} : ${eur(b.revenue)} / ${eur(b.expenses)}">
          <div style="display:flex;gap:2px;align-items:flex-end;height:100%;width:100%;justify-content:center">
            <i style="width:46%;height:${(b.revenue / max) * 100}%"></i><i class="exp" style="width:46%;height:${(b.expenses / max) * 100}%"></i></div>
          <small>${label(b)}</small></div>`)}</div>
        <div class="legend"><span>Chiffre d'affaires</span><span class="exp">Dépenses</span></div></div>` : ''}

      <div class="card" style="margin-top:12px"><b>Détail du calcul</b>
        <dl class="kv" style="margin-top:10px">
          <dt>Courses via l'application (${s.ridesApp})</dt><dd>${eur(s.revenueApp)}</dd>
          <dt>Recettes hors application</dt><dd>${eur(s.revenueOther)}</dd>
          <dt><b>= Chiffre d'affaires</b></dt><dd>${eur(s.revenueTotal)}</dd>
          <dt>− Dépenses professionnelles</dt><dd>${eur(s.expenses)}</dd>
          <dt><b>= Bénéfice estimé</b></dt><dd>${eur(s.profit)}</dd></dl>
        <p class="hint">Montants TTC tels que saisis. Estimation avant impôts et cotisations sociales : elle ne remplace pas votre comptabilité.</p></div>

      ${cats.length ? h`<div class="card"><b>Dépenses par catégorie</b>
        ${cats.map(([k, v]) => h`<div style="margin-top:10px"><div class="row between small"><span>${EXPENSE_CATEGORIES[k] || k}</span><b>${eur(v)}</b></div>
          <div style="height:6px;background:#eef1f5;border-radius:4px;margin-top:4px"><div style="height:6px;border-radius:4px;background:#f2a5a0;width:${(v / s.expenses) * 100}%"></div></div></div>`)}</div>` : ''}

      <a class="btn ghost" href="#/chauffeur/depenses">${icon('plus', 18)} Saisir une dépense ou une recette</a>
    </div>`);

    root.querySelectorAll('[data-p]').forEach((b) => (b.onclick = () => { period = b.dataset.p; sessionStorage.setItem('finPeriod', period); draw(); }));
    root.querySelector('#prev').onclick = () => { ref = shift(period, ref, -1); draw(); };
    root.querySelector('#next').onclick = () => { ref = shift(period, ref, 1); draw(); };
    root.querySelector('#xl').onclick = (e) => busy(e.currentTarget, async () => {
      const JSZip = await getJSZip();
      const blob = await xlsx(JSZip, financeSheets(data, s, from, to, periodLabel(period, from)));
      download(`finances-${isoDate(from)}.xlsx`, blob);
      toast('Fichier Excel téléchargé');
    });
  };
  await draw();
}

/** Feuilles Excel : résumé, courses, recettes, dépenses */
export function financeSheets(data, s, from, to, label) {
  const E = (v) => ({ v: Number(v || 0), fmt: 'eur' });
  return [
    { name: 'Résumé', rows: [['Période', label], ['Du', { v: isoDate(from), fmt: 'date' }], ['Au', { v: isoDate(addDays(to, -1)), fmt: 'date' }],
      ['Courses via l\'application', E(s.revenueApp)], ['Recettes hors application', E(s.revenueOther)], ['Chiffre d\'affaires', E(s.revenueTotal)],
      ['Dépenses', E(s.expenses)], ['Bénéfice estimé', E(s.profit)], ['Nombre de courses', s.rides], ['Heures travaillées', s.onlineHours],
      ['Durée moyenne d\'une course (min)', s.avgRideMinutes]] },
    { name: 'Courses', rows: [['Date', 'Départ', 'Arrivée', 'Prix TTC'], ...data.bookings.map((b) => [
      { v: isoDate(b.completed_at), fmt: 'date' }, b.pickup_address, b.dropoff_address, E(b.price)])] },
    { name: 'Recettes', rows: [['Date', 'Source', 'Libellé', 'Courses', 'Heures', 'Montant TTC'], ...data.revenues.map((r) => [
      { v: r.earned_on, fmt: 'date' }, r.source, r.label || '', r.rides_count || 0, Number(r.hours || 0), E(r.amount_ttc)])] },
    { name: 'Dépenses', rows: [['Date', 'Catégorie', 'Libellé', 'TVA', 'Montant TTC'], ...data.expenses.map((x) => [
      { v: x.spent_on, fmt: 'date' }, EXPENSE_CATEGORIES[x.category] || x.category, x.label || '', E(x.vat_amount), E(x.amount_ttc)])] },
  ];
}

// ---------------------------------------------------------------- Dépenses & recettes
export async function entries(ctx) {
  const { api, root } = ctx;
  let month = startOfMonth(new Date());
  let tab = 'depenses';

  const draw = async () => {
    const from = isoDate(month), to = isoDate(addDays(addMonths(month, 1), -1));
    const [expenses, revenues] = await Promise.all([api.listExpenses(from, to), api.listRevenues(from, to)]);
    if (!ctx.isCurrent()) return;
    const list = tab === 'depenses' ? expenses : revenues;
    const total = list.reduce((s, x) => s + Number(x.amount_ttc), 0);
    mount(root, h`<div class="screen no-tabs">${topbar('Dépenses & recettes')}
      <div class="seg"><button data-t="depenses" class="${tab === 'depenses' ? 'on' : ''}">Dépenses</button>
        <button data-t="recettes" class="${tab === 'recettes' ? 'on' : ''}">Recettes hors appli</button></div>
      <div class="row between" style="margin:12px 0"><button class="icon-btn" id="prev" aria-label="Mois précédent">${icon('back')}</button>
        <b style="text-transform:capitalize">${monthLabel(month)}</b>
        <button class="icon-btn" id="next" aria-label="Mois suivant" style="transform:rotate(180deg)">${icon('back')}</button></div>
      <div class="card row between"><span class="muted">Total du mois</span><b class="big-price" style="font-size:24px">${eur(total)}</b></div>
      ${tab === 'recettes' ? h`<p class="hint" style="margin-bottom:10px">Ajoutez ici ce que vous gagnez ailleurs (autres plateformes, clients payés hors application) pour un tableau de bord complet.</p>` : ''}
      ${list.length ? h`<div class="list">${list.map((x) => h`<div class="item">
        <div class="grow"><b>${tab === 'depenses' ? EXPENSE_CATEGORIES[x.category] || x.category : x.source}</b>
          <div class="small muted">${dateShort(tab === 'depenses' ? x.spent_on : x.earned_on)}${x.label ? ' · ' + x.label : ''}${tab === 'recettes' && x.rides_count ? ` · ${x.rides_count} courses` : ''}${tab === 'recettes' && Number(x.hours) ? ` · ${num(x.hours)} h` : ''}</div></div>
        <b>${eur(x.amount_ttc)}</b><button class="icon-btn" data-del="${x.id}" aria-label="Supprimer">${icon('trash', 18)}</button></div>`)}</div>`
        : h`<div class="card flat">${empty(tab === 'depenses' ? '🧾' : '💶', tab === 'depenses' ? 'Aucune dépense ce mois-ci' : 'Aucune recette saisie ce mois-ci')}</div>`}
      <div style="height:90px"></div>
      <div class="sticky-actions"><button class="btn" id="add">${icon('plus', 18)} ${tab === 'depenses' ? 'Ajouter une dépense' : 'Ajouter une recette'}</button></div></div>`);

    root.querySelectorAll('[data-t]').forEach((b) => (b.onclick = () => { tab = b.dataset.t; draw(); }));
    root.querySelector('#prev').onclick = () => { month = addMonths(month, -1); draw(); };
    root.querySelector('#next').onclick = () => { month = addMonths(month, 1); draw(); };
    root.querySelectorAll('[data-del]').forEach((b) => (b.onclick = async () => {
      if (!(await confirmSheet('Supprimer cette ligne ?', '', { ok: 'Supprimer', danger: true }))) return;
      busy(b, async () => { await (tab === 'depenses' ? api.removeExpense(b.dataset.del) : api.removeRevenue(b.dataset.del)); toast('Supprimé'); draw(); });
    }));
    root.querySelector('#add').onclick = () => (tab === 'depenses' ? addExpense() : addRevenue());
  };

  const today = isoDate(new Date());
  const addExpense = () => {
    const s = sheet(h`<h2>Nouvelle dépense</h2><form id="ef">
      <label class="field"><span>Catégorie</span><select class="input" name="category">${Object.entries(EXPENSE_CATEGORIES).map(([k, l]) => h`<option value="${k}">${l}</option>`)}</select></label>
      <div class="row"><label class="field grow"><span>Montant TTC (€)</span><input class="input" name="amount_ttc" type="number" inputmode="decimal" step="0.01" min="0" required></label>
        <label class="field grow"><span>dont TVA (€)</span><input class="input" name="vat_amount" type="number" inputmode="decimal" step="0.01" min="0" value="0"></label></div>
      <label class="field"><span>Date</span><input class="input" name="spent_on" type="date" value="${today}" required></label>
      <label class="field"><span>Libellé (facultatif)</span><input class="input" name="label" maxlength="200" placeholder="Ex. : Plein Total A6"></label>
      <button class="btn" type="submit">Enregistrer</button></form>`);
    const f = s.el.querySelector('#ef');
    f.onsubmit = (e) => { e.preventDefault(); const v = formData(f);
      if (Number(v.vat_amount || 0) > Number(v.amount_ttc)) return toast('La TVA ne peut pas dépasser le montant', true);
      busy(f.querySelector('[type=submit]'), async () => {
        await api.addExpense({ category: v.category, amount_ttc: Number(v.amount_ttc), vat_amount: Number(v.vat_amount || 0), spent_on: v.spent_on, label: v.label || null });
        s.close(); toast('Dépense enregistrée'); month = startOfMonth(new Date(v.spent_on + 'T12:00:00')); draw();
      }); };
  };
  const addRevenue = () => {
    const s = sheet(h`<h2>Nouvelle recette</h2><form id="rf">
      <label class="field"><span>Source</span><input class="input" name="source" list="srcs" maxlength="40" required placeholder="Ex. : Uber, Heetch, client direct">
        <datalist id="srcs"><option>Uber</option><option>Bolt</option><option>Heetch</option><option>Free Now</option><option>Client direct</option></datalist></label>
      <label class="field"><span>Montant TTC (€)</span><input class="input" name="amount_ttc" type="number" inputmode="decimal" step="0.01" min="0" required></label>
      <div class="row"><label class="field grow"><span>Nombre de courses</span><input class="input" name="rides_count" type="number" min="0" value="0"></label>
        <label class="field grow"><span>Heures travaillées</span><input class="input" name="hours" type="number" step="0.25" min="0" value="0"></label></div>
      <label class="field"><span>Date</span><input class="input" name="earned_on" type="date" value="${today}" required></label>
      <label class="field"><span>Libellé (facultatif)</span><input class="input" name="label" maxlength="200"></label>
      <p class="hint">Les heures saisies ici s'ajoutent aux heures « en ligne » mesurées par l'application.</p>
      <button class="btn" type="submit">Enregistrer</button></form>`);
    const f = s.el.querySelector('#rf');
    f.onsubmit = (e) => { e.preventDefault(); const v = formData(f);
      busy(f.querySelector('[type=submit]'), async () => {
        await api.addRevenue({ source: v.source, amount_ttc: Number(v.amount_ttc), rides_count: Number(v.rides_count || 0), hours: Number(v.hours || 0), earned_on: v.earned_on, label: v.label || null });
        s.close(); toast('Recette enregistrée'); month = startOfMonth(new Date(v.earned_on + 'T12:00:00')); draw();
      }); };
  };
  await draw();
}
