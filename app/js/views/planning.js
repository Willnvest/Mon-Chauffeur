// Planning du chauffeur : vues jour / semaine / mois, réservations et disponibilités
import { h, mount, busy, toast, icon, tabbar, sheet, formData, confirmSheet } from '../ui.js';
import { time, dateLong, monthLabel, startOfDay, addDays, startOfWeek, startOfMonth, addMonths, isoDate, sameDay, monthGrid, eur } from '../lib/format.js';
import { bookingRow } from './driver.js';

const ACTIVE = ['pending', 'accepted', 'in_progress', 'completed'];

export async function driverPlanning(ctx) {
  const { api, state, root, query } = ctx;
  let view = query.vue || sessionStorage.getItem('planningView') || 'semaine';
  let sel = query.jour ? startOfDay(new Date(query.jour + 'T12:00:00')) : startOfDay(new Date());

  const range = () => {
    if (view === 'jour') return [sel, addDays(sel, 1)];
    if (view === 'semaine') { const a = startOfWeek(sel); return [a, addDays(a, 7)]; }
    const a = startOfWeek(startOfMonth(sel)); return [a, addDays(a, 42)];
  };

  const draw = async () => {
    const [from, to] = range();
    const [bookings, slots] = await Promise.all([
      api.listBookings({ from, to }),
      api.listAvailability(state.profile.id, from, to),
    ]);
    if (!ctx.isCurrent()) return;
    const bk = bookings.filter((b) => ACTIVE.includes(b.status));
    const dayBookings = (d) => bk.filter((b) => sameDay(b.pickup_at, d));
    const daySlots = (d) => slots.filter((s) => new Date(s.starts_at) < addDays(d, 1) && new Date(s.ends_at) > d);

    const dots = (d) => {
      const list = dayBookings(d);
      return h`<span class="n">${list.slice(0, 3).map((b) => h`<i class="${b.status === 'pending' ? '' : 'ok'}"></i>`)}</span>`;
    };

    let grid = '';
    if (view === 'mois') {
      grid = h`<div class="row between" style="margin:4px 0 10px"><button class="icon-btn" id="prev" aria-label="Mois précédent">${icon('back')}</button>
        <b style="text-transform:capitalize">${monthLabel(sel)}</b>
        <button class="icon-btn" id="next" aria-label="Mois suivant" style="transform:rotate(180deg)">${icon('back')}</button></div>
        <div class="cal">${['L', 'M', 'M', 'J', 'V', 'S', 'D'].map((d) => h`<div class="dow">${d}</div>`)}
        ${monthGrid(sel).map(({ date: d, inMonth }) => h`<button data-day="${isoDate(d)}" class="${inMonth ? '' : 'out'} ${sameDay(d, new Date()) ? 'today' : ''} ${sameDay(d, sel) ? 'sel' : ''}"
          aria-label="${dateLong(d)}">${d.getDate()}${dots(d)}</button>`)}</div>`;
    } else if (view === 'semaine') {
      const a = startOfWeek(sel);
      grid = h`<div class="row between" style="margin:4px 0 10px"><button class="icon-btn" id="prev" aria-label="Semaine précédente">${icon('back')}</button>
        <b>Semaine du ${a.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}</b>
        <button class="icon-btn" id="next" aria-label="Semaine suivante" style="transform:rotate(180deg)">${icon('back')}</button></div>
        <div class="week">${Array.from({ length: 7 }, (_, i) => addDays(a, i)).map((d) => h`<button class="d ${sameDay(d, sel) ? 'sel' : ''}" data-day="${isoDate(d)}">
          ${d.toLocaleDateString('fr-FR', { weekday: 'short' }).replace('.', '')}<b>${d.getDate()}</b>
          <span class="tiny">${dayBookings(d).length ? dayBookings(d).length + ' 🚗' : daySlots(d).some((s) => s.kind === 'available') ? '✓' : '·'}</span></button>`)}</div>`;
    } else {
      grid = h`<div class="row between" style="margin:4px 0 10px"><button class="icon-btn" id="prev" aria-label="Jour précédent">${icon('back')}</button>
        <b style="text-transform:capitalize">${dateLong(sel)}</b>
        <button class="icon-btn" id="next" aria-label="Jour suivant" style="transform:rotate(180deg)">${icon('back')}</button></div>`;
    }

    const dB = dayBookings(sel), dS = daySlots(sel);
    const dayTotal = dB.filter((b) => b.price != null && b.status !== 'pending').reduce((s, b) => s + Number(b.price), 0);
    mount(root, h`<div class="screen"><div class="topbar"><h1>Planning</h1>
        <button class="btn small shrink" id="today" style="margin-left:auto">Aujourd'hui</button></div>
      <div class="seg" role="tablist">${[['jour', 'Jour'], ['semaine', 'Semaine'], ['mois', 'Mois']].map(([k, l]) =>
        h`<button role="tab" data-view="${k}" class="${view === k ? 'on' : ''}" aria-selected="${view === k}">${l}</button>`)}</div>
      <div style="margin-top:12px">${grid}</div>

      <div class="section-title row between"><span style="text-transform:capitalize">${view === 'jour' ? 'Courses' : dateLong(sel)}</span>
        ${dayTotal ? h`<span class="small muted">${eur(dayTotal)} prévus</span>` : ''}</div>
      ${dB.length ? h`<div class="list">${dB.map((b) => bookingRow(b))}</div>` : h`<div class="card flat small muted">Aucune course ce jour-là.</div>`}

      <div class="section-title row between"><span>Disponibilités</span>
        <button class="btn small ghost shrink" id="addSlot">${icon('plus', 16)} Ajouter</button></div>
      ${dS.length ? h`<div class="list">${dS.map((s) => h`<div class="item slot ${s.kind}">
        <div class="grow"><b>${time(s.starts_at)} – ${time(s.ends_at)}</b>
          <div class="small muted">${s.kind === 'available' ? 'Disponible pour réservations' : 'Indisponible'}${s.note ? ' · ' + s.note : ''}</div></div>
        <button class="icon-btn" data-del="${s.id}" aria-label="Supprimer">${icon('trash', 18)}</button></div>`)}</div>`
        : h`<div class="card flat small muted">Aucun créneau. Ajoutez vos disponibilités : vos clients les voient sur votre fiche et réservent plus facilement.</div>`}
    </div>${tabbar('driver', 'planning', state.badges)}`);

    root.querySelectorAll('[data-view]').forEach((b) => (b.onclick = () => { view = b.dataset.view; sessionStorage.setItem('planningView', view); draw(); }));
    root.querySelectorAll('[data-day]').forEach((b) => (b.onclick = () => { sel = startOfDay(new Date(b.dataset.day + 'T12:00:00')); draw(); }));
    const step = (n) => { sel = view === 'mois' ? addMonths(sel, n) : addDays(sel, view === 'semaine' ? 7 * n : n); draw(); };
    root.querySelector('#prev').onclick = () => step(-1);
    root.querySelector('#next').onclick = () => step(1);
    root.querySelector('#today').onclick = () => { sel = startOfDay(new Date()); draw(); };
    root.querySelectorAll('[data-del]').forEach((b) => (b.onclick = async () => {
      if (!(await confirmSheet('Supprimer ce créneau ?', '', { ok: 'Supprimer', danger: true }))) return;
      busy(b, async () => { await api.removeAvailability(b.dataset.del); toast('Créneau supprimé'); draw(); });
    }));
    root.querySelector('#addSlot').onclick = () => addSlot(sel);
  };

  const addSlot = (day) => {
    const s = sheet(h`<h2>Nouveau créneau</h2>
      <form id="sf"><label class="field"><span>Jour</span><input class="input" type="date" name="day" value="${isoDate(day)}" required></label>
      <div class="row"><label class="field grow"><span>De</span><input class="input" type="time" name="from" value="08:00" required></label>
        <label class="field grow"><span>À</span><input class="input" type="time" name="to" value="18:00" required></label></div>
      <div class="seg" id="kind" style="margin-bottom:12px"><button type="button" class="on" data-k="available">Disponible</button><button type="button" data-k="unavailable">Indisponible</button></div>
      <label class="field"><span>Répéter</span><select class="input" name="repeat">
        <option value="0">Ce jour seulement</option><option value="5">Du lundi au vendredi (cette semaine)</option>
        <option value="7">Tous les jours pendant 7 jours</option><option value="28">Tous les jours pendant 4 semaines</option></select></label>
      <label class="field"><span>Note (facultatif)</span><input class="input" name="note" maxlength="200" placeholder="Ex. : uniquement aéroports"></label>
      <button class="btn" type="submit">Enregistrer</button></form>`);
    let kind = 'available';
    s.el.querySelectorAll('#kind button').forEach((b) => (b.onclick = () => { kind = b.dataset.k; s.el.querySelectorAll('#kind button').forEach((x) => x.classList.toggle('on', x === b)); }));
    const f = s.el.querySelector('#sf');
    f.onsubmit = (e) => {
      e.preventDefault();
      const v = formData(f);
      const base = new Date(v.day + 'T12:00:00');
      if (v.to <= v.from) return toast('L\'heure de fin doit être après l\'heure de début', true);
      const n = Number(v.repeat);
      let days = [base];
      if (n === 5) { const mon = startOfWeek(base); days = Array.from({ length: 5 }, (_, i) => addDays(mon, i)).filter((d) => d >= startOfDay(new Date())); }
      else if (n > 0) days = Array.from({ length: n }, (_, i) => addDays(base, i));
      busy(f.querySelector('[type=submit]'), async () => {
        for (const d of days) {
          const ds = isoDate(d);
          await api.addAvailability({ starts_at: new Date(`${ds}T${v.from}`).toISOString(), ends_at: new Date(`${ds}T${v.to}`).toISOString(), kind, note: v.note || null });
        }
        s.close(); toast(days.length > 1 ? `${days.length} créneaux ajoutés` : 'Créneau ajouté'); draw();
      });
    };
  };

  await draw();
  const onChange = () => { if (ctx.isCurrent()) draw(); };
  window.addEventListener('vtc:bookings', onChange);
  return () => window.removeEventListener('vtc:bookings', onChange);
}
