// Espace chauffeur : accueil, demandes, clients, profil, carte de visite / QR code
import { h, raw, mount, busy, toast, formData, avatar, icon, tabbar, topbar, empty, fullName, shortName,
  confirmSheet, sheet, download, shareOrCopy, resizeImage } from '../ui.js';
import { eur, num, dateLong, dateTime, time, relativeDay, startOfDay, addDays, STATUS_LABEL, BOOKING_LABEL, isoDate } from '../lib/format.js';
import { summarize } from '../lib/finance.js';
import { qrSvg } from '../lib/qr.js';
import { PUBLIC_URL, APP_VERSION } from '../config.js';
import { ensurePush } from '../lib/push.js';
import { sosSheet, reportSheet, toggleBlock } from './safety.js';
import { priceHelper } from './pro.js';
import { isNativeAndroid, isAndroidBrowser, APK_URL } from '../lib/native.js';

export const driverLink = (code) => `${PUBLIC_URL}#/d/${code}`;

function statusText(s) {
  return {
    online: 'Vos clients voient que vous êtes disponible et peuvent vous envoyer des demandes.',
    busy: 'Vous êtes en course. Vos clients peuvent réserver pour plus tard.',
    offline: 'Vos clients voient que vous êtes indisponible.',
  }[s];
}

export function bookingRow(b, { as = 'driver' } = {}) {
  const other = as === 'driver' ? (b.client || { first_name: b.client_name || 'Compte supprimé', last_name: '' })
    : (b.driver?.profile || { first_name: 'Chauffeur', last_name: 'supprimé' });
  const href = as === 'driver' ? `#/chauffeur/demande/${b.id}` : `#/client/trajet/${b.id}`;
  return h`<a class="item" href="${href}">${avatar(other)}
    <div class="grow"><div class="row between"><b class="ellipsis">${shortName(other)}</b>${b.price != null ? h`<b>${eur(b.price)}</b>` : ''}</div>
    <div class="small muted ellipsis">${b.pickup_address} → ${b.dropoff_address}</div>
    <div class="row between tiny" style="margin-top:4px"><span class="faint">${relativeDay(b.pickup_at)}, ${time(b.pickup_at)}</span>
      <span class="pill ${b.status}">${BOOKING_LABEL[b.status]}</span></div></div></a>`;
}

// ---------------------------------------------------------------- Accueil
export async function home(ctx) {
  const { api, state, root } = ctx;
  const today = startOfDay(new Date()), tomorrow = addDays(today, 1);
  const load = async () => {
    const [bookings, completed, revenues, expenses, log] = await Promise.all([
      api.listBookings({ status: ['pending', 'accepted', 'in_progress'] }),
      api.listCompletedBookings(today, tomorrow),
      api.listRevenues(isoDate(today), isoDate(today)),
      api.listExpenses(isoDate(today), isoDate(today)),
      api.statusLog(today, tomorrow),
    ]);
    return { bookings, s: summarize({ bookings: completed, revenues, expenses, statusLog: log }, today, tomorrow) };
  };
  const draw = ({ bookings, s }) => {
    const d = state.driver, p = state.profile;
    const pending = bookings.filter((b) => b.status === 'pending');
    const upcoming = bookings.filter((b) => b.status !== 'pending');
    mount(root, h`<div class="screen">
      <div class="row between" style="margin-bottom:14px">
        <div><h1>Bonjour ${p.first_name}</h1><div class="muted small" style="text-transform:capitalize">${dateLong(new Date())}</div></div>
        <a href="#/chauffeur/profil">${avatar(p, { status: d.status })}</a></div>

      <div class="card dark">
        <div class="row between"><div><h2 style="color:#fff">${{ online: 'Vous êtes disponible', busy: 'Vous êtes en course', offline: 'Vous êtes hors ligne' }[d.status]}</h2>
          <p class="muted small" style="margin:6px 0 0">${statusText(d.status)}</p></div>
          <label class="switch" aria-label="Disponible"><input type="checkbox" id="sw" ${d.status !== 'offline' ? raw('checked') : ''}><span></span></label></div>
        <div class="seg" style="margin-top:14px;background:rgba(255,255,255,.1)" role="radiogroup" aria-label="Statut">
          ${['online', 'busy', 'offline'].map((k) => h`<button data-st="${k}" class="${d.status === k ? 'on' : ''}" role="radio" aria-checked="${d.status === k}"
            style="${d.status === k ? '' : 'color:#cfd5e2'}">${STATUS_LABEL[k]}</button>`)}</div>
      </div>

      <div class="stats" style="margin-top:12px">
        <div class="stat"><b>${eur(s.revenueTotal)}</b><span>CA du jour</span></div>
        <div class="stat"><b>${s.rides}</b><span>Courses</span></div>
        <div class="stat"><b>${num(s.onlineHours)} h</b><span>En ligne</span></div></div>

      ${pending.length ? h`<div class="section-title">Nouvelles demandes (${pending.length})</div>
        ${pending.map((b) => h`<div class="card lime" style="margin-bottom:10px">
          <div class="row">${avatar(b.client)}<div class="grow"><b>${shortName(b.client)}</b>
            <div class="small muted">${relativeDay(b.pickup_at)} à ${time(b.pickup_at)} · ${b.passengers} pass.</div></div></div>
          <div class="small" style="margin:10px 0">${b.pickup_address} → ${b.dropoff_address}</div>
          <a class="btn" href="#/chauffeur/demande/${b.id}">Voir la demande et le profil</a></div>`)}` : ''}

      <div class="section-title">Prochaines réservations</div>
      ${upcoming.length ? h`<div class="list">${upcoming.map((b) => bookingRow(b))}</div>`
        : h`<div class="card flat">${empty('🗓️', 'Aucune course prévue', 'Les demandes de vos clients apparaîtront ici.')}</div>`}

      <div class="section-title">Raccourcis</div>
      <div class="stats two">
        <a class="stat" href="#/chauffeur/carte" style="text-decoration:none">${icon('qr', 26)}<span style="display:block;margin-top:4px">Mon QR code</span></a>
        <a class="stat" href="#/chauffeur/factures" style="text-decoration:none">${icon('doc', 26)}<span style="display:block;margin-top:4px">Factures</span></a>
      </div>
    </div>${tabbar('driver', 'accueil', state.badges)}`);

    const setStatus = (st) => busy(null, async () => {
      state.driver = await api.setStatus(st);
      draw({ bookings, s });
    });
    root.querySelectorAll('[data-st]').forEach((b) => (b.onclick = () => setStatus(b.dataset.st)));
    root.querySelector('#sw').onchange = (e) => setStatus(e.target.checked ? 'online' : 'offline');
  };
  draw(await load());
  const onChange = async () => { if (ctx.isCurrent()) draw(await load()); };
  window.addEventListener('vtc:bookings', onChange);
  return () => window.removeEventListener('vtc:bookings', onChange);
}

// ---------------------------------------------------------------- Demande / course (écran 5)
export async function request(ctx) {
  const { api, root, params, go } = ctx;
  const draw = async () => {
    const b = await api.getBooking(params.id);
    const history = (await api.listBookings({ status: ['completed'] })).filter((x) => x.client_id === b.client_id);
    const c = b.client || { id: null, first_name: b.client_name || 'Compte supprimé', last_name: '' };
    const st = b.status;
    mount(root, h`<div class="screen no-tabs">
      ${topbar(st === 'pending' ? 'Nouvelle demande' : 'Course')}
      <div class="card">
        <div class="row">${avatar(c)}<div class="grow"><b>${fullName(c)}</b>
          <div class="small muted">${history.length} course${history.length > 1 ? 's' : ''} avec vous</div></div>
          <span class="pill ${st}">${BOOKING_LABEL[st]}</span></div>
        ${c.id ? h`<a class="btn ghost small" style="width:100%;margin-top:12px" href="#/chauffeur/client/${c.id}">Voir le profil complet</a>` : ''}
      </div>
      <div class="card">
        <div class="route"><div><small>Départ</small>${b.pickup_address}</div><div><small>Arrivée</small>${b.dropoff_address}</div></div>
        <dl class="kv" style="margin-top:14px"><dt>Date</dt><dd>${dateTime(b.pickup_at)}</dd>
          <dt>Passagers</dt><dd>${b.passengers}</dd><dt>Bagages</dt><dd>${b.luggage}</dd>
          ${b.price != null ? h`<dt>Prix</dt><dd>${eur(b.price)}</dd>` : ''}
          ${b.completed_at ? h`<dt>Terminée à</dt><dd>${time(b.completed_at)}</dd>` : ''}</dl>
        ${b.notes ? h`<div class="banner info" style="margin-top:12px">${b.notes}</div>` : ''}
        ${b.driver_message ? h`<p class="small muted" style="margin-bottom:0">Votre réponse : ${b.driver_message}</p>` : ''}
      </div>
      ${['accepted', 'in_progress', 'completed'].includes(st) ? h`<a class="btn ghost small" style="width:100%;margin-top:12px" href="#/chauffeur/bon/${b.id}">${icon('doc', 18)} Bon de réservation</a>` : ''}
      <div id="loyal"></div>
      ${['accepted', 'in_progress'].includes(st) ? h`<button class="btn sos" id="sos" style="margin-top:12px">🚨 SOS</button>` : ''}
      ${b.client_id ? h`<div class="center" style="margin-top:6px"><button class="link small" id="report">Signaler un problème avec ce client</button></div>` : ''}
      ${!b.client_id ? '' : (b.client_phone || c.phone) ? h`<div class="btn-row" style="margin-top:12px">
        <a class="btn ghost small" href="tel:${b.client_phone || c.phone}">${icon('phone', 18)} Appeler</a>
        <a class="btn ghost small" href="#/chat/${b.client_id}/${b.driver_id}">${icon('chat', 18)} Message</a></div>`
        : h`<a class="btn ghost small" style="width:100%;margin-top:12px" href="#/chat/${b.client_id}/${b.driver_id}">${icon('chat', 18)} Message</a>`}
      <div style="height:150px"></div>
      <div class="sticky-actions" id="actions"></div></div>`);

    if (b.client_id && ['accepted', 'in_progress'].includes(st)) api.loyaltyStatus(ctx.state.profile.id, b.client_id).then((ls) => {
      if (!ls?.reward_available || !ctx.isCurrent() || (b.driver_message || '').includes('Récompense fidélité')) return;
      const el = root.querySelector('#loyal'); if (!el) return;
      mount(el, h`<div class="card lime"><b>🎁 Récompense fidélité disponible</b><div class="small">${ls.reward_type === 'percent' ? `${Number(ls.reward_value)} %` : eur(ls.reward_value)} de réduction pour ce client.</div>
        <button class="btn small" id="redeem" style="margin-top:8px">Appliquer sur cette course</button></div>`);
      el.querySelector('#redeem').onclick = (e) => busy(e.target, async () => { const d = await api.redeemLoyalty(b.id); toast(`Réduction de ${eur(d)} appliquée`); draw(); });
    });
    root.querySelector('#sos')?.addEventListener('click', () => sosSheet(api, b, `Course avec le client ${fullName(c)}, départ ${b.pickup_address}`));
    root.querySelector('#report')?.addEventListener('click', () => reportSheet(api, b.client_id, fullName(c), b.id));
    const actions = root.querySelector('#actions');
    const upd = (patch, msg) => busy(null, async () => { await api.updateBooking(b.id, patch); toast(msg); draw(); });
    if (st === 'pending') {
      mount(actions, h`<div class="btn-row"><button class="btn ghost shrink" id="no">Refuser</button><button class="btn" id="yes">Accepter la course</button></div>`);
      actions.querySelector('#yes').onclick = async () => {
        const conflicts = await api.bookingConflicts(b.id).catch(() => []);
        const s = sheet(h`<h2>Accepter la course</h2>
          ${conflicts.length ? h`<div class="banner danger" style="margin-top:10px"><b>Attention : vous avez déjà ${conflicts.length > 1 ? `${conflicts.length} courses` : 'une course'} à moins d'une heure</b>
            ${conflicts.map((o) => h`<div class="small">${time(o.pickup_at)} · ${o.pickup_address}</div>`)}</div>` : ''}
          <label class="field" style="margin-top:14px"><span>Prix TTC annoncé au client (€)</span>
            <input class="input" id="price" type="number" inputmode="decimal" min="0" step="0.5" value="${b.price ?? ''}" placeholder="Ex. 35"></label>
          <div id="helper"></div>
          <label class="field"><span>Message au client (facultatif)</span><input class="input" id="msg" maxlength="500" placeholder="Je serai devant l'entrée"></label>
          <button class="btn" id="ok">Confirmer</button>`);
        const helper = s.el.querySelector('#helper'); helper.dataset.at = b.pickup_at;
        priceHelper(api, helper, (p) => { s.el.querySelector('#price').value = p; });
        s.el.querySelector('#ok').onclick = (e) => busy(e.target, async () => {
          const price = s.el.querySelector('#price').value;
          await api.updateBooking(b.id, { status: 'accepted', price: price === '' ? null : Number(price), driver_message: s.el.querySelector('#msg').value || null });
          s.close(); toast('Course acceptée — le client est prévenu'); draw();
        });
      };
      actions.querySelector('#no').onclick = () => {
        const s = sheet(h`<h2>Refuser la demande</h2><label class="field" style="margin-top:14px"><span>Motif (facultatif)</span>
          <input class="input" id="msg" maxlength="500" placeholder="Déjà en course à cette heure"></label><button class="btn danger" id="ok">Refuser</button>`);
        s.el.querySelector('#ok').onclick = (e) => busy(e.target, async () => {
          await api.updateBooking(b.id, { status: 'refused', driver_message: s.el.querySelector('#msg').value || null });
          s.close(); toast('Demande refusée'); draw();
        });
      };
    } else if (st === 'accepted') {
      mount(actions, h`<div class="btn-row"><button class="btn ghost shrink" id="cancel">Annuler</button><button class="btn lime" id="start">Démarrer la course</button></div>`);
      actions.querySelector('#start').onclick = async () => {
        await upd({ status: 'in_progress' }, 'Course démarrée');
        if (ctx.state.driver.status !== 'busy') ctx.state.driver = await api.setStatus('busy');
      };
      actions.querySelector('#cancel').onclick = async () => {
        if (await confirmSheet('Annuler la course ?', 'Le client sera prévenu.', { ok: 'Annuler la course', danger: true })) upd({ status: 'cancelled' }, 'Course annulée');
      };
    } else if (st === 'in_progress') {
      mount(actions, h`<button class="btn" id="end">Terminer la course</button>`);
      actions.querySelector('#end').onclick = () => {
        const s = sheet(h`<h2>Terminer la course</h2><label class="field" style="margin-top:14px"><span>Prix final TTC (€)</span>
          <input class="input" id="price" type="number" inputmode="decimal" min="0" step="0.5" value="${b.price ?? ''}"></label>
          <button class="btn" id="ok">Terminer</button>`);
        s.el.querySelector('#ok').onclick = (e) => busy(e.target, async () => {
          const v = s.el.querySelector('#price').value;
          if (v === '') throw new Error('Indiquez le prix de la course');
          await api.updateBooking(b.id, { price: Number(v) });
          await api.updateBooking(b.id, { status: 'completed' });
          if (ctx.state.driver.status === 'busy') ctx.state.driver = await api.setStatus('online');
          s.close(); toast('Course terminée'); draw();
        });
      };
    } else if (st === 'completed') {
      mount(actions, h`<button class="btn" id="inv">${icon('doc', 18)} Créer la facture</button>`);
      actions.querySelector('#inv').onclick = (e) => busy(e.target, async () => {
        const priv = await api.getDriverPrivate();
        const inv = await api.createInvoice({
          client_profile_id: b.client_id, client_name: fullName(c), client_email: c.email || null,
          booking_id: b.id, service_date: isoDate(b.completed_at || b.pickup_at), vat_regime: priv.vat_regime,
          pickup_address: b.pickup_address, dropoff_address: b.dropoff_address,
        });
        const rate = priv.vat_regime === 'franchise' ? 0 : Number(priv.vat_rate);
        const ht = Math.round((Number(b.price || 0) / (1 + rate / 100)) * 100) / 100;
        await api.replaceLines(inv.id, [{ description: `Course VTC du ${dateTime(b.pickup_at)} — ${b.pickup_address} → ${b.dropoff_address}`.slice(0, 300), quantity: 1, unit_price_ht: ht, vat_rate: rate }]);
        go(`/chauffeur/facture/${inv.id}`);
      });
    } else actions.remove();
  };
  await draw();
  const onChange = (e) => { if ((e.detail?.resync || e.detail?.new?.id === params.id) && ctx.isCurrent()) draw(); };
  window.addEventListener('vtc:bookings', onChange);
  return () => window.removeEventListener('vtc:bookings', onChange);
}

// ---------------------------------------------------------------- Clients
export async function clients(ctx) {
  const { api, root, state } = ctx;
  const [list, done] = await Promise.all([api.listMyClients(), api.listBookings({ status: ['completed'] })]);
  const stats = {};
  done.forEach((b) => { const s = (stats[b.client_id] ||= { n: 0, ca: 0, last: null }); s.n++; s.ca += Number(b.price || 0); s.last = b.pickup_at; });
  let filter = 'all', q = '';
  mount(root, h`<div class="screen"><div class="topbar"><h1>Mes clients</h1><span class="pill plain" style="background:#e9ecf1">${list.length}</span></div>
    <div class="search"><input class="input" id="q" type="search" placeholder="Rechercher un client" aria-label="Rechercher"></div>
    <div class="chips" style="margin:12px 0"><button class="chip on" data-f="all">Tous</button><button class="chip" data-f="fav">Favoris</button><button class="chip" data-f="recent">Récents</button></div>
    <div id="out"></div></div>${tabbar('driver', 'clients', state.badges)}`);
  const out = root.querySelector('#out');
  const draw = () => {
    let rows = list.filter((c) => fullName(c.client).toLowerCase().includes(q) || (c.client.phone || '').replace(/\s/g, '').includes(q.replace(/\s/g, '')));
    if (filter === 'fav') rows = rows.filter((c) => c.driver_favorite);
    rows.sort((a, b) => (filter === 'recent' ? new Date(b.created_at) - new Date(a.created_at) : (b.driver_favorite - a.driver_favorite) || fullName(a.client).localeCompare(fullName(b.client))));
    mount(out, rows.length ? h`<div class="list">${rows.map((c) => {
      const s = stats[c.client.id];
      return h`<a class="item chev" href="#/chauffeur/client/${c.client.id}">${avatar(c.client)}<div class="grow">
        <b>${fullName(c.client)} ${c.driver_favorite ? '★' : ''}</b>
        <div class="small muted">${s ? `${s.n} course${s.n > 1 ? 's' : ''} · ${eur(s.ca)}` : 'Aucune course'}${c.hidden_by_client ? ' · vous a retiré' : ''}</div></div></a>`;
    })}</div>` : list.length ? empty('🔎', 'Aucun résultat') : empty('👋', 'Pas encore de client', 'Montrez votre QR code à vos clients : ils apparaîtront ici dès leur inscription.'));
  };
  root.querySelector('#q').oninput = (e) => { q = e.target.value.trim().toLowerCase(); draw(); };
  root.querySelectorAll('[data-f]').forEach((b) => (b.onclick = () => {
    filter = b.dataset.f; root.querySelectorAll('[data-f]').forEach((x) => x.classList.toggle('on', x === b)); draw();
  }));
  draw();
}

// ---------------------------------------------------------------- Profil client (écran 6)
export async function clientProfile(ctx) {
  const { api, root, params, state } = ctx;
  const [contacts, bookings] = await Promise.all([api.listMyClients(), api.listBookings()]);
  const ct = contacts.find((c) => c.client.id === params.id);
  if (!ct) { mount(root, h`<div class="screen no-tabs">${topbar('Client')}${empty('🤷', 'Client introuvable')}</div>`); return; }
  const c = ct.client;
  const mine = bookings.filter((b) => b.client_id === c.id).sort((a, b) => new Date(b.pickup_at) - new Date(a.pickup_at));
  const done = mine.filter((b) => b.status === 'completed');
  const cancelled = mine.filter((b) => b.status === 'cancelled' && b.cancelled_by === c.id).length;
  const ca = done.reduce((s, b) => s + Number(b.price || 0), 0);
  mount(root, h`<div class="screen no-tabs">
    <div class="hero"><div class="row" style="justify-content:space-between"><button class="icon-btn dark" data-back aria-label="Retour">${icon('back')}</button>
      <button class="icon-btn dark" id="fav" aria-label="Favori" style="color:${ct.driver_favorite ? '#c8f04a' : '#fff'}">${icon('star')}</button></div>
      ${avatar(c, { size: 'lg' })}<h1 style="color:#fff;margin-top:10px">${fullName(c)}</h1>
      <div class="muted small">Client depuis ${new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric' }).format(new Date(ct.created_at))}</div></div>
    <div class="hero-card">
      <div class="stats"><div class="stat"><b>${done.length}</b><span>Courses</span></div><div class="stat"><b>${eur(ca)}</b><span>Chiffre d'affaires</span></div>
        <div class="stat"><b>${cancelled}</b><span>Annulations</span></div></div>
      <div class="card" style="margin-top:12px"><dl class="kv"><dt>Téléphone</dt><dd>${c.phone || '—'}</dd><dt>E-mail</dt><dd class="ellipsis">${c.email || '—'}</dd></dl></div>
      <div class="card"><label class="field" style="margin:0"><span>Note privée (préférences, habitudes…)</span>
        <textarea class="input" id="note" maxlength="500" placeholder="Ex. préfère le silence, 2 bagages">${ct.driver_note || ''}</textarea></label>
        <button class="btn ghost small" id="save" style="margin-top:8px">Enregistrer la note</button></div>
      <div class="section-title">Historique</div>
      ${mine.length ? h`<div class="list">${mine.slice(0, 30).map((b) => bookingRow(b))}</div>` : h`<div class="card flat">${empty('🚗', 'Aucune course pour le moment')}</div>`}
      ${ct.blocked_by_client ? h`<div class="banner danger small" style="margin-top:12px">Ce client vous a bloqué.</div>` : ''}
      <div class="center" style="margin-top:18px;display:grid;gap:12px"><button class="link small" id="report">Signaler ce client</button>
        <button class="link small" id="block" style="color:var(--red)">${ct.blocked_by_driver ? 'Débloquer ce client' : 'Bloquer ce client'}</button></div>
    </div><div style="height:90px"></div>
    <div class="sticky-actions"><div class="btn-row">
      ${c.phone ? h`<a class="btn ghost" href="tel:${c.phone}">${icon('phone', 18)} Appeler</a>` : ''}
      <a class="btn" href="#/chat/${c.id}/${state.profile.id}">${icon('chat', 18)} Message</a></div></div></div>`);
  root.querySelector('#report').onclick = () => reportSheet(api, c.id, fullName(c));
  root.querySelector('#block').onclick = () => toggleBlock(api, c.id, state.profile.id, 'driver', ct.blocked_by_driver, c.first_name, () => location.reload());
  root.querySelector('#save').onclick = (e) => busy(e.target, async () => {
    await api.updateContact(c.id, state.profile.id, { driver_note: root.querySelector('#note').value || null }); toast('Note enregistrée');
  });
  root.querySelector('#fav').onclick = () => busy(null, async () => {
    ct.driver_favorite = !ct.driver_favorite;
    await api.updateContact(c.id, state.profile.id, { driver_favorite: ct.driver_favorite });
    root.querySelector('#fav').style.color = ct.driver_favorite ? '#c8f04a' : '#fff';
    toast(ct.driver_favorite ? 'Ajouté aux favoris' : 'Retiré des favoris');
  });
}

// ---------------------------------------------------------------- Historique des courses
export async function history({ api, root }) {
  const all = (await api.listBookings()).filter((b) => ['completed', 'cancelled', 'refused'].includes(b.status)).reverse();
  mount(root, h`<div class="screen no-tabs">${topbar('Historique des courses')}
    ${all.length ? h`<div class="list">${all.map((b) => bookingRow(b))}</div>` : empty('🚗', 'Aucune course terminée')}</div>`);
}

// ---------------------------------------------------------------- Menu « Plus »
export async function more({ root, state, api }) {
  const item = (href, ic, label, sub = '') => h`<a class="item chev" href="${href}"><span class="avatar tone-0" style="width:38px;height:38px">${icon(ic, 19)}</span>
    <div class="grow"><b>${label}</b>${sub ? h`<div class="small muted">${sub}</div>` : ''}</div></a>`;
  const notifOk = 'Notification' in window && Notification.permission === 'granted';
  mount(root, h`<div class="screen"><div class="topbar"><h1>Plus</h1></div>
    <a class="card row" href="#/chauffeur/profil" style="text-decoration:none">${avatar(state.profile, { status: state.driver.status })}
      <div class="grow"><b>${fullName(state.profile)}</b><div class="small muted">Profil, véhicule et photo</div></div>${icon('back', 0)}</a>
    <div class="section-title">Activité</div>
    <div class="list">${item('#/chauffeur/carte', 'qr', 'Carte de visite & QR code', 'À montrer à vos clients')}
      ${item('#/chauffeur/finances', 'euro', 'Tableau de bord financier', 'Chiffre d\'affaires, dépenses, bénéfice')}
      ${item('#/chauffeur/depenses', 'plus', 'Dépenses & recettes', 'Carburant, péages, courses hors application…')}
      ${item('#/chauffeur/factures', 'doc', 'Factures & avoirs')}
      ${item('#/chauffeur/courses', 'route', 'Historique des courses')}</div>
    <div class="section-title">Outils pro</div>
    <div class="list">${item('#/chauffeur/tarifs', 'euro', 'Mes tarifs', 'Grille, forfaits, simulateur')}
      ${item('#/chauffeur/devis', 'doc', 'Devis', 'Prix fermes acceptés en un geste')}
      ${item('#/chauffeur/fidelite', 'star', 'Fidélité', 'Récompensez vos clients réguliers')}
      ${item('#/chauffeur/page-pro', 'share', 'Page professionnelle', 'Votre vitrine en ligne')}</div>
    <div class="section-title">Compte</div>
    <div class="list">${item('#/chauffeur/abonnement', 'star', 'Mon abonnement', 'Formule, paiement, factures')}
      ${item('#/chauffeur/legal', 'doc', 'Informations légales & facturation', 'SIRET, carte VTC, TVA')}
      ${item('#/chauffeur/documents', 'doc', 'Mes documents professionnels', 'Carte VTC, permis, assurance…')}
      ${item('#/securite', 'shield', 'Sécurité', 'SOS, contacts de confiance, signalements')}
      ${isNativeAndroid() ? h`<a class="item chev" href="monchauffeur://bulle"><span class="avatar tone-2" style="width:38px;height:38px">🫧</span><div class="grow"><b>Bulle flottante</b><div class="small muted">Accès rapide par-dessus vos autres applis</div></div></a>`
        : isAndroidBrowser() ? h`<a class="item chev" href="#/application-android"><span class="avatar tone-2" style="width:38px;height:38px">📲</span><div class="grow"><b>Application Android</b><div class="small muted">Avec bulle flottante, comme Uber</div></div></a>` : ''}
      ${item('#/chauffeur/sauvegarde', 'download', 'Mes données', 'Copie de sauvegarde, suppression du compte')}
      <button class="item" id="notif"><span class="avatar tone-2" style="width:38px;height:38px">🔔</span><div class="grow"><b>Notifications</b>
        <div class="small muted" data-notif-state>${notifOk ? 'Activées sur cet appareil' : 'Appuyez pour les activer'}</div></div></button>
      <a class="item" href="#/confidentialite"><span class="avatar tone-4" style="width:38px;height:38px">🔒</span><div class="grow"><b>Confidentialité et conditions</b><div class="small muted">Données personnelles, CGU, mentions légales</div></div></a>
      <button class="item" id="out"><span class="avatar" style="width:38px;height:38px;background:var(--red-soft);color:var(--red)">${icon('logout', 20)}</span><div class="grow"><b style="color:var(--red)">Se déconnecter</b></div></button></div>
    ${state.admin ? h`<div class="section-title">Plateforme</div><div class="list">${item('#/admin', 'shield', 'Administration', state.admin.is_owner ? 'Administrateur principal' : 'Administrateur')}</div>` : ''}
    <p class="center tiny faint" style="margin-top:18px">Version ${APP_VERSION}</p>
  </div>${tabbar('driver', 'plus', state.badges)}`);
  root.querySelector('#out').onclick = async () => { if (await confirmSheet('Se déconnecter ?', 'Vos données restent enregistrées.', { ok: 'Se déconnecter' })) api.signOut(); };
  root.querySelector('#notif').onclick = () => askNotifications(api);
}

// Autorisation déjà refusée : le téléphone ne redemande plus, il faut la débloquer dans ses réglages
function notifBlockedHelp() {
  const installed = matchMedia('(display-mode: standalone)').matches;
  confirmSheet('Notifications bloquées sur ce téléphone',
    installed
      ? 'Appui long sur l\'icône Mon Chauffeur › Infos sur l\'appli › Notifications › activer. Puis rouvrez l\'application et touchez à nouveau « Notifications ».'
      : 'Dans Chrome : touchez l\'icône à gauche de l\'adresse (en haut) › Autorisations › Notifications › Autoriser. Puis rechargez la page et touchez à nouveau « Notifications ».',
    { ok: 'Compris', cancel: null });
}

export async function askNotifications(api) {
  if (!('Notification' in window)) return toast('Sur iPhone : ajoutez d\'abord l\'application à l\'écran d\'accueil (Partager › Sur l\'écran d\'accueil).', true);
  const r = await Notification.requestPermission();
  if (r !== 'granted') return notifBlockedHelp();
  let ok = false;
  try { ok = await ensurePush(api); } catch (e) { console.warn(e); }
  toast(ok ? 'Notifications activées, même téléphone verrouillé' : 'Notifications activées quand l\'application est ouverte');
  document.querySelectorAll('[data-notif-state]').forEach((el) => { el.textContent = ok ? 'Activées, même téléphone verrouillé' : 'Activées quand l\'application est ouverte'; });
}

// ---------------------------------------------------------------- Modifier profil + véhicule
const AMENITIES = ['Climatisation', 'Chargeur téléphone', 'Eau offerte', 'Wi-Fi', 'Siège enfant', 'Paiement par carte', 'Animaux acceptés', 'Grand coffre'];
export async function editProfile(ctx) {
  const { api, root, state } = ctx;
  const p = state.profile, d = state.driver;
  const am = new Set(d.amenities || []);
  mount(root, h`<div class="screen no-tabs">${topbar('Mon profil')}
    <form id="f">
    <div class="card center">
      <label style="cursor:pointer;display:inline-block">${avatar(p, { size: 'lg' })}<input type="file" accept="image/*" id="ph" hidden>
        <div class="link small">Changer la photo</div></label></div>
    <div class="card">
      <div class="row"><label class="field grow"><span>Prénom</span><input class="input" name="first_name" value="${p.first_name}" required maxlength="80"></label>
        <label class="field grow"><span>Nom</span><input class="input" name="last_name" value="${p.last_name}" required maxlength="80"></label></div>
      <label class="field"><span>Téléphone</span><input class="input" name="phone" type="tel" value="${p.phone || ''}" maxlength="30"></label>
      <label class="field"><span>Présentation</span><textarea class="input" name="bio" maxlength="500" placeholder="Chauffeur VTC depuis 2021, ponctuel et discret…">${d.bio || ''}</textarea></label>
      <label class="field"><span>Langues parlées</span><input class="input" name="languages" value="${(d.languages || []).join(', ')}" placeholder="Français, anglais"></label>
      <span class="small bold muted">À bord</span>
      <div class="chips" style="margin-top:8px" id="am">${AMENITIES.map((a) => h`<button type="button" class="chip ${am.has(a) ? 'on' : ''}" data-a="${a}">${a}</button>`)}</div>
    </div>
    <div class="section-title">Véhicule</div>
    <div class="card">
      ${d.vehicle_photo_url ? h`<img class="vehicle-photo" src="${d.vehicle_photo_url}" alt="Véhicule" style="margin-bottom:10px">` : ''}
      <label class="btn ghost small" style="width:100%;margin-bottom:14px">${icon('plus', 18)} ${d.vehicle_photo_url ? 'Changer' : 'Ajouter'} la photo du véhicule<input type="file" accept="image/*" id="vph" hidden></label>
      <label class="field"><span>Type</span><select class="input" name="vehicle_type">${['', 'Berline', 'Berline électrique', 'Berline hybride', 'Van', 'SUV', 'Monospace', 'Prestige'].map((t) => h`<option ${t === (d.vehicle_type || '') ? raw('selected') : ''}>${t}</option>`)}</select></label>
      <div class="row"><label class="field grow"><span>Marque</span><input class="input" name="vehicle_brand" value="${d.vehicle_brand || ''}" maxlength="40"></label>
        <label class="field grow"><span>Modèle</span><input class="input" name="vehicle_model" value="${d.vehicle_model || ''}" maxlength="40"></label></div>
      <div class="row"><label class="field grow"><span>Couleur</span><input class="input" name="vehicle_color" value="${d.vehicle_color || ''}" maxlength="30"></label>
        <label class="field" style="width:110px"><span>Places</span><input class="input" name="vehicle_seats" type="number" min="1" max="9" value="${d.vehicle_seats || ''}"></label></div>
      <label class="field"><span>Immatriculation</span><input class="input" name="vehicle_plate" value="${d.vehicle_plate || ''}" maxlength="15" style="text-transform:uppercase"></label>
      <label class="row small"><input type="checkbox" name="show_plate" ${d.show_plate ? raw('checked') : ''} style="width:22px;height:22px"> Montrer l'immatriculation à mes clients (utile pour vous reconnaître)</label>
    </div>
    <div class="section-title">Tarifs indicatifs</div>
    <div class="card"><div class="row"><label class="field grow"><span>Prise en charge (€)</span><input class="input" name="default_base_fare" type="number" step="0.5" min="0" value="${d.default_base_fare ?? ''}"></label>
      <label class="field grow"><span>Prix au km (€)</span><input class="input" name="default_rate_km" type="number" step="0.05" min="0" value="${d.default_rate_km ?? ''}"></label></div>
      <p class="hint" style="margin:0">Affichés à titre indicatif ; le prix de chaque course est fixé à l'acceptation.</p></div>
    <div style="height:90px"></div>
    <div class="sticky-actions"><button class="btn" type="submit">Enregistrer</button></div></form></div>`);

  root.querySelectorAll('[data-a]').forEach((b) => (b.onclick = () => { const a = b.dataset.a; am.has(a) ? am.delete(a) : am.add(a); b.classList.toggle('on'); }));
  const upload = (input, kind, apply) => (input.onchange = () => busy(null, async () => {
    const f = input.files[0]; if (!f) return;
    toast('Envoi de la photo…');
    const url = await api.uploadPhoto(await resizeImage(f, kind === 'avatar' ? 512 : 1280), kind);
    await apply(url); toast('Photo enregistrée'); editProfile(ctx);
  }));
  upload(root.querySelector('#ph'), 'avatar', async (url) => { state.profile = await api.updateProfile({ avatar_url: url }); });
  upload(root.querySelector('#vph'), 'vehicle', async (url) => { state.driver = await api.updateDriver({ vehicle_photo_url: url }); });
  const f = root.querySelector('#f');
  f.onsubmit = (e) => {
    e.preventDefault();
    const v = formData(f);
    if (!v.first_name || !v.last_name) return toast('Prénom et nom obligatoires', true);
    busy(f.querySelector('[type=submit]'), async () => {
      state.profile = await api.updateProfile({ first_name: v.first_name, last_name: v.last_name, phone: v.phone || null });
      state.driver = await api.updateDriver({
        bio: v.bio || null, languages: v.languages ? v.languages.split(',').map((x) => x.trim()).filter(Boolean) : [],
        amenities: [...am], vehicle_type: v.vehicle_type || null, vehicle_brand: v.vehicle_brand || null,
        vehicle_model: v.vehicle_model || null, vehicle_color: v.vehicle_color || null,
        vehicle_seats: v.vehicle_seats ? Number(v.vehicle_seats) : null, vehicle_plate: v.vehicle_plate ? v.vehicle_plate.toUpperCase() : null,
        show_plate: !!v.show_plate, default_base_fare: v.default_base_fare === '' ? null : Number(v.default_base_fare),
        default_rate_km: v.default_rate_km === '' ? null : Number(v.default_rate_km),
      });
      toast('Profil enregistré');
      history.back();
    });
  };
}

// ---------------------------------------------------------------- Informations légales
export async function editLegal({ api, root }) {
  const x = await api.getDriverPrivate();
  const fld = (name, label, attrs = '', hint = '') => h`<label class="field"><span>${label}</span>
    <input class="input" name="${name}" value="${x[name] ?? ''}" ${raw(attrs)}>${hint ? h`<div class="hint">${hint}</div>` : ''}</label>`;
  mount(root, h`<div class="screen no-tabs">${topbar('Informations légales')}
    <div class="banner info" style="margin-bottom:12px">Ces informations sont privées. Elles apparaissent uniquement sur vos factures.</div>
    <form id="f"><div class="card">
      ${fld('legal_name', 'Nom ou raison sociale', 'maxlength="120"', 'Entrepreneur individuel : votre nom suivi de « EI ».')}
      ${fld('legal_form', 'Forme juridique', 'maxlength="60" placeholder="Micro-entreprise, EI, SASU…"')}
      ${fld('siret', 'SIRET', 'inputmode="numeric" maxlength="14" pattern="[0-9]{14}"', '14 chiffres, sans espaces.')}
      ${fld('vat_number', 'N° TVA intracommunautaire', 'maxlength="20"', 'Seulement si vous êtes assujetti à la TVA.')}
      ${fld('address_line', 'Adresse professionnelle', 'maxlength="200"')}
      <div class="row">${fld('postal_code', 'Code postal', 'maxlength="10" inputmode="numeric"')}${fld('city', 'Ville', 'maxlength="80"')}</div>
    </div>
    <div class="section-title">Activité VTC</div>
    <div class="card">
      ${fld('vtc_card_number', 'N° de carte professionnelle VTC', 'maxlength="40"')}
      <label class="field"><span>Date d'expiration de la carte</span><input class="input" type="date" name="vtc_card_expiry" value="${x.vtc_card_expiry || ''}"></label>
      ${fld('evtc_number', 'N° d\'inscription au registre VTC', 'maxlength="40"')}
      ${fld('insurance_company', 'Assureur (RC circulation / transport de personnes)', 'maxlength="80"')}
      ${fld('insurance_policy', 'N° de contrat', 'maxlength="60"')}
    </div>
    <div class="section-title">Facturation</div>
    <div class="card">
      <label class="field"><span>Régime de TVA</span><select class="input" name="vat_regime">
        <option value="franchise" ${x.vat_regime === 'franchise' ? raw('selected') : ''}>Franchise en base (pas de TVA facturée)</option>
        <option value="tva" ${x.vat_regime === 'tva' ? raw('selected') : ''}>Assujetti à la TVA</option></select></label>
      ${fld('vat_rate', 'Taux de TVA par défaut (%)', 'type="number" step="0.1" min="0" max="30"', 'Transport de voyageurs : 10 % en règle générale.')}
      ${fld('payment_terms', 'Conditions de paiement', 'maxlength="200"')}
      <label class="field"><span>Pied de facture (facultatif)</span><textarea class="input" name="invoice_footer" maxlength="500">${x.invoice_footer || ''}</textarea></label>
    </div>
    <div style="height:90px"></div><div class="sticky-actions"><button class="btn" type="submit">Enregistrer</button></div></form></div>`);
  const f = root.querySelector('#f');
  if (x.vtc_card_expiry && new Date(x.vtc_card_expiry) < addDays(new Date(), 60)) toast('Attention : votre carte VTC expire bientôt', true);
  f.onsubmit = (e) => {
    e.preventDefault();
    const v = formData(f);
    if (v.siret && !/^\d{14}$/.test(v.siret.replace(/\s/g, ''))) return toast('Le SIRET doit contenir 14 chiffres', true);
    const siret = v.siret ? v.siret.replace(/\s/g, '') : null;
    const patch = {};
    for (const k of ['legal_name', 'legal_form', 'vat_number', 'address_line', 'postal_code', 'city', 'vtc_card_number', 'evtc_number', 'insurance_company', 'insurance_policy', 'invoice_footer']) patch[k] = v[k] || null;
    Object.assign(patch, { siret, siren: siret ? siret.slice(0, 9) : null, vtc_card_expiry: v.vtc_card_expiry || null, vat_regime: v.vat_regime,
      vat_rate: v.vat_rate === '' ? 10 : Number(v.vat_rate), payment_terms: v.payment_terms || 'Paiement à réception' });
    busy(f.querySelector('[type=submit]'), async () => { await api.updateDriverPrivate(patch); toast('Informations enregistrées'); history.back(); });
  };
}

// ---------------------------------------------------------------- Carte de visite & QR code
const CARD_COLORS = ['#0f1729', '#1f3a5f', '#14532d', '#5b21b6', '#7c2d12', '#111111'];
export async function card(ctx) {
  const { api, root, state } = ctx;
  const d = state.driver, p = state.profile;
  const link = driverLink(d.public_code);
  const vehicle = [d.vehicle_brand, d.vehicle_model].filter(Boolean).join(' ');
  mount(root, h`<div class="screen no-tabs">${topbar('Ma carte & QR code')}
    <div class="bizcard" style="background:${raw(d.card_color)}">
      <div class="row">${avatar(p)}<div><b style="font-size:18px">${fullName(p)}</b><div class="small" style="opacity:.75">Chauffeur VTC${vehicle ? ' · ' + vehicle : ''}</div></div></div>
      ${d.card_tagline ? h`<p style="margin:14px 0 0;position:relative;z-index:1">${d.card_tagline}</p>` : ''}
      <div class="center" style="margin-top:18px;position:relative;z-index:1"><div class="qr" id="qr">${raw(qrSvg(link, { size: 230 }))}</div>
        <div class="small" style="margin-top:10px;opacity:.85">Scannez pour me réserver directement</div>
        <div class="tiny" style="opacity:.6;margin-top:2px">Code : ${d.public_code}</div></div>
    </div>
    <div class="btn-row" style="margin-top:14px"><button class="btn ghost small" id="dl">${icon('download', 18)} Télécharger</button>
      <button class="btn small" id="sh">${icon('share', 18)} Partager le lien</button></div>
    <div class="section-title">Personnaliser</div>
    <div class="card"><label class="field"><span>Phrase d'accroche</span><input class="input" id="tag" maxlength="120" value="${d.card_tagline || ''}" placeholder="Ponctuel, discret, à votre service 7j/7"></label>
      <span class="small bold muted">Couleur</span>
      <div class="row" style="margin:8px 0 14px">${CARD_COLORS.map((c) => h`<button type="button" data-c="${c}" aria-label="Couleur ${c}" style="width:38px;height:38px;border-radius:50%;border:3px solid ${c === d.card_color ? '#c8f04a' : '#fff'};background:${raw(c)};box-shadow:var(--shadow);cursor:pointer"></button>`)}</div>
      <button class="btn ghost small" id="save" style="width:100%">Enregistrer</button></div>
    <div class="banner info" style="margin-top:12px">Astuce : imprimez la carte en grand format et posez-la sur votre appui-tête. Le client la scanne avec l'appareil photo de son téléphone : aucune application à installer.</div>
  </div>`);
  let color = d.card_color;
  root.querySelectorAll('[data-c]').forEach((b) => (b.onclick = () => { color = b.dataset.c; root.querySelector('.bizcard').style.background = color;
    root.querySelectorAll('[data-c]').forEach((x) => (x.style.borderColor = x === b ? '#c8f04a' : '#fff')); }));
  root.querySelector('#save').onclick = (e) => busy(e.target, async () => {
    state.driver = await api.updateDriver({ card_tagline: root.querySelector('#tag').value || null, card_color: color });
    toast('Carte enregistrée'); card(ctx);
  });
  root.querySelector('#sh').onclick = () => shareOrCopy({ title: 'Réservez-moi directement', text: `${p.first_name}, chauffeur VTC — réservez-moi directement :`, url: link });
  root.querySelector('#dl').onclick = (e) => busy(e.target, async () => {
    const blob = await qrPng(link, `${fullName(p)} — Chauffeur VTC`, 'Scannez pour me réserver directement', color);
    const file = new File([blob], `qr-${d.public_code}.png`, { type: 'image/png' });
    const r = await shareOrCopy({ title: 'Mon QR code', files: [file] }).catch(() => 'fail');
    if (r !== 'shared' && r !== 'cancel') download(file.name, blob);
  });
}

/** Image PNG imprimable du QR code */
export async function qrPng(link, title, subtitle, color = '#0f1729') {
  const W = 1200, H = 1500;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d');
  g.fillStyle = color; g.fillRect(0, 0, W, H);
  g.fillStyle = '#fff'; g.beginPath(); g.roundRect(150, 260, 900, 900, 50); g.fill();
  const img = new Image();
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(qrSvg(link, { size: 820, margin: 2 }));
  await img.decode();
  g.drawImage(img, 190, 300, 820, 820);
  g.fillStyle = '#fff'; g.textAlign = 'center';
  g.font = 'bold 64px -apple-system, Roboto, Arial, sans-serif'; g.fillText(title, W / 2, 170);
  g.font = '44px -apple-system, Roboto, Arial, sans-serif'; g.fillText(subtitle, W / 2, 1270);
  g.font = '32px -apple-system, Roboto, Arial, sans-serif'; g.globalAlpha = .7; g.fillText(link.replace(/^https?:\/\//, ''), W / 2, 1360);
  return new Promise((r) => c.toBlob(r, 'image/png'));
}

// Page de téléchargement de l'application Android (bulle flottante)
export function androidApp(ctx) {
  mount(ctx.root, h`<div class="screen no-tabs">${topbar('Application Android')}
    <div class="card"><b>Mon Chauffeur pour Android</b><p class="small">La même application, avec en plus une <b>bulle flottante</b> : elle reste visible par-dessus le GPS ou la musique, touchez-la pour revenir à vos courses.</p>
      <a class="btn" href="${APK_URL}">${icon('download', 18)} Télécharger l'application</a></div>
    <div class="card small"><b>Installation (1 minute)</b><ol class="steps">
      <li>Touchez « Télécharger », puis ouvrez le fichier <b>MonChauffeur.apk</b>.</li>
      <li>Si Android le demande, autorisez Chrome à <b>installer des applications inconnues</b>, puis touchez <b>Installer</b>.</li>
      <li>Ouvrez Mon Chauffeur depuis sa nouvelle icône et reconnectez-vous une fois.</li>
      <li>Plus › <b>Bulle flottante</b> › Activer, puis autorisez « Afficher par-dessus les autres applications ».</li>
      <li>Vous pouvez ensuite supprimer l'ancienne icône installée depuis Chrome.</li></ol></div>
    <p class="hint">L'application vient directement de Mon Chauffeur (hors Google Play) : c'est pourquoi Android affiche un avertissement.</p>
  </div>`);
}
