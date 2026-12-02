// Espace client : mes chauffeurs, profil chauffeur, réservation, trajets, profil
import { h, raw, mount, busy, toast, formData, avatar, icon, tabbar, topbar, empty, fullName, shortName,
  confirmSheet, sheet, resizeImage } from '../ui.js';
import { eur, dateTime, time, relativeDay, addDays, startOfDay, isoDate, STATUS_LABEL, BOOKING_LABEL, dateLong } from '../lib/format.js';
import { bookingRow, askNotifications } from './driver.js';
import { sosSheet, reportSheet, toggleBlock } from './safety.js';
import { loyaltyCard } from './pro.js';
import { APP_VERSION } from '../config.js';

// ---------------------------------------------------------------- Mes chauffeurs (écran 1)
export async function drivers(ctx) {
  const { api, root, state } = ctx;
  let list = await api.listMyDrivers();
  let filter = 'all';
  const draw = () => {
    const order = { online: 0, busy: 1, offline: 2 };
    let rows = [...list].sort((a, b) => (b.client_favorite - a.client_favorite) || (order[a.driver.status] - order[b.driver.status]));
    if (filter === 'online') rows = rows.filter((c) => c.driver.status === 'online');
    if (filter === 'fav') rows = rows.filter((c) => c.client_favorite);
    const counts = { online: list.filter((c) => c.driver.status === 'online').length, busy: list.filter((c) => c.driver.status === 'busy').length };
    mount(root, h`<div class="screen">
      <div class="row between" style="margin-bottom:14px"><div><h1>Mes chauffeurs</h1>
        <div class="small muted">${list.length ? h`<span style="color:var(--green)">●</span> ${counts.online} disponible${counts.online > 1 ? 's' : ''} · <span style="color:var(--orange)">●</span> ${counts.busy} occupé${counts.busy > 1 ? 's' : ''}` : 'Bonjour ' + state.profile.first_name}</div></div>
        <a class="icon-btn" href="#/client/ajouter" aria-label="Ajouter un chauffeur">${icon('plus')}</a></div>
      ${list.length ? h`<div class="chips" style="margin-bottom:12px">
          <button class="chip ${filter === 'all' ? 'on' : ''}" data-f="all">Tous (${list.length})</button>
          <button class="chip ${filter === 'online' ? 'on' : ''}" data-f="online">Disponibles (${counts.online})</button>
          <button class="chip ${filter === 'fav' ? 'on' : ''}" data-f="fav">Favoris</button></div>
        <div class="col">${rows.map(({ driver: d, client_favorite }) => {
          const veh = [d.vehicle_type, d.vehicle_brand && `${d.vehicle_brand} ${d.vehicle_model || ''}`].filter(Boolean).join(' · ');
          return h`<a class="card ${d.status === 'online' ? 'lime' : ''}" href="#/client/chauffeur/${d.id}" style="text-decoration:none;display:block">
            <div class="row">${avatar(d.profile, { status: d.status })}<div class="grow"><b>${shortName(d.profile)} ${client_favorite ? '★' : ''}</b>
              <div class="small muted ellipsis">${veh || 'Chauffeur VTC'}</div></div><span class="pill ${d.status}">${STATUS_LABEL[d.status]}</span></div></a>`;
        })}${rows.length ? '' : empty('🔎', 'Aucun chauffeur dans ce filtre')}</div>`
        : h`<div class="card center" style="margin-top:20px"><div style="font-size:44px">🚘</div><h2>Ajoutez votre premier chauffeur</h2>
          <p class="muted small">Scannez le QR code que vous présente votre chauffeur, ou saisissez son code.</p>
          <a class="btn" href="#/client/ajouter">${icon('qr', 18)} Ajouter un chauffeur</a></div>`}
    </div>${tabbar('client', 'chauffeurs', state.badges)}`);
    root.querySelectorAll('[data-f]').forEach((b) => (b.onclick = () => { filter = b.dataset.f; draw(); }));
  };
  draw();
  const onDriver = (e) => {
    const n = e.detail?.new; if (!n) return;
    const c = list.find((x) => x.driver.id === n.id);
    if (c && c.driver.status !== n.status) { c.driver.status = n.status; if (ctx.isCurrent()) draw(); }
  };
  window.addEventListener('vtc:drivers', onDriver);
  return () => window.removeEventListener('vtc:drivers', onDriver);
}

// ---------------------------------------------------------------- Ajouter un chauffeur (code ou scan)
export async function addDriver(ctx) {
  const { api, root, go } = ctx;
  const canScan = 'BarcodeDetector' in window && navigator.mediaDevices?.getUserMedia;
  mount(root, h`<div class="screen no-tabs">${topbar('Ajouter un chauffeur')}
    ${canScan ? h`<div class="card center"><video id="v" playsinline muted style="width:100%;border-radius:14px;background:#000;display:none"></video>
      <button class="btn" id="scan">${icon('qr', 18)} Scanner son QR code</button></div>`
      : h`<div class="banner info">Pour scanner : ouvrez l'appareil photo de votre téléphone et visez le QR code du chauffeur. Ou saisissez son code ci-dessous.</div>`}
    <form class="card" id="f" style="margin-top:12px"><label class="field"><span>Code du chauffeur</span>
      <input class="input" name="code" maxlength="7" autocapitalize="characters" placeholder="Ex. K7M2QXP" style="text-transform:uppercase;letter-spacing:.15em;font-weight:700"></label>
      <button class="btn">Ajouter</button></form></div>`);
  const add = (code, btn) => busy(btn, async () => {
    const id = await api.addDriverByCode(code.trim().toUpperCase());
    toast('Chauffeur ajouté'); go(`/client/chauffeur/${id}`);
  });
  const f = root.querySelector('#f');
  f.onsubmit = (e) => { e.preventDefault(); const c = formData(f).code; if (c.length < 7) return toast('Le code contient 7 caractères', true); add(c, f.querySelector('button')); };
  let stream = null, stop = false;
  root.querySelector('#scan')?.addEventListener('click', async (e) => {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      const v = root.querySelector('#v'); v.srcObject = stream; v.style.display = 'block'; await v.play(); e.target.style.display = 'none';
      const det = new window.BarcodeDetector({ formats: ['qr_code'] });
      const loop = async () => {
        if (stop) return;
        try {
          const codes = await det.detect(v);
          const m = codes.map((c) => c.rawValue.match(/#\/d\/([A-Z0-9]{7})/i)).find(Boolean);
          if (m) { stream.getTracks().forEach((t) => t.stop()); return add(m[1]); }
        } catch {}
        requestAnimationFrame(loop);
      };
      loop();
    } catch { toast("Impossible d'accéder à l'appareil photo", true); }
  });
  return () => { stop = true; stream?.getTracks().forEach((t) => t.stop()); };
}

// ---------------------------------------------------------------- Profil du chauffeur (écran 2)
export async function driverProfile(ctx) {
  const { api, root, params, state, go } = ctx;
  const [d, contacts, mine, avail] = await Promise.all([
    api.getDriver(params.id), api.listMyDrivers(), api.listBookings(),
    api.listAvailability(params.id, startOfDay(new Date()), addDays(startOfDay(new Date()), 7)),
  ]);
  const ct = contacts.find((c) => c.driver.id === d.id);
  const rides = mine.filter((b) => b.driver_id === d.id && b.status === 'completed').length;
  const p = d.profile;
  const years = Math.max(0, new Date().getFullYear() - new Date(d.created_at).getFullYear());
  const veh = [d.vehicle_brand, d.vehicle_model].filter(Boolean).join(' ');
  mount(root, h`<div class="screen no-tabs">
    <div class="hero"><div class="row between"><button class="icon-btn dark" data-back aria-label="Retour">${icon('back')}</button>
      <button class="icon-btn dark" id="fav" aria-label="Favori" style="color:${ct?.client_favorite ? '#c8f04a' : '#fff'}">${icon('star')}</button></div>
      ${avatar(p, { size: 'lg', status: d.status })}<h1 style="color:#fff;margin-top:10px">${shortName(p)}</h1>
      <div class="muted small">Chauffeur VTC · sur l'application depuis ${new Date(d.created_at).getFullYear()}</div>
      <div style="margin-top:10px"><span class="pill ${d.status}">${STATUS_LABEL[d.status]}</span></div></div>
    <div class="hero-card">
      <div class="stats"><div class="stat"><b>${rides}</b><span>Courses ensemble</span></div><div class="stat"><b>${(d.languages || []).length || '—'}</b><span>Langue${(d.languages || []).length > 1 ? 's' : ''}</span></div>
        <div class="stat"><b>${years ? years + ' an' + (years > 1 ? 's' : '') : 'Nouveau'}</b><span>Ancienneté</span></div></div>
      ${veh || d.vehicle_type ? h`<div class="card" style="margin-top:12px"><div class="row">${icon('car')}<div class="grow"><b>${d.vehicle_type || 'Véhicule'}</b>
        <div class="small muted">${[veh, d.vehicle_color, d.vehicle_seats && d.vehicle_seats + ' places', d.show_plate && d.vehicle_plate].filter(Boolean).join(' · ')}</div></div></div>
        ${d.vehicle_photo_url ? h`<img class="vehicle-photo" style="margin-top:12px" src="${d.vehicle_photo_url}" alt="Véhicule">` : ''}
        ${d.languages?.length ? h`<p class="small muted" style="margin:10px 0 0">Langues parlées : ${d.languages.join(', ')}</p>` : ''}</div>` : ''}
      <div id="loyal"></div>
      ${d.bio ? h`<div class="card"><p style="margin:0">${d.bio}</p></div>` : ''}
      ${d.amenities?.length ? h`<div class="section-title">À bord</div><div class="chips">${d.amenities.map((a) => h`<span class="chip">${a}</span>`)}</div>` : ''}
      <div class="section-title">Disponibilités annoncées (7 jours)</div>
      ${avail.filter((a) => a.kind === 'available').length ? h`<div class="list">${avail.filter((a) => a.kind === 'available').map((a) => h`<div class="item slot">
        <div class="grow"><b style="text-transform:capitalize">${relativeDay(a.starts_at)}</b><div class="small muted">${time(a.starts_at)} – ${time(a.ends_at)}${a.note ? ' · ' + a.note : ''}</div></div></div>`)}</div>`
        : h`<div class="card flat small muted">Aucun créneau publié. Vous pouvez quand même envoyer une demande : le chauffeur l'acceptera s'il est libre.</div>`}
      ${ct?.blocked_by_driver ? h`<div class="banner danger small" style="margin-top:12px">Ce chauffeur n'accepte plus vos demandes.</div>` : ''}
      <div class="center" style="margin-top:18px;display:grid;gap:12px"><button class="link small" id="rm" style="color:var(--red)">Retirer ce chauffeur de mes contacts</button>
        <button class="link small" id="report">Signaler ce chauffeur</button>
        <button class="link small" id="block" style="color:var(--red)">${ct?.blocked_by_client ? 'Débloquer ce chauffeur' : 'Bloquer ce chauffeur'}</button></div>
    </div><div style="height:90px"></div>
    <div class="sticky-actions"><div class="btn-row"><a class="btn ghost shrink" href="#/chat/${state.profile.id}/${d.id}">${icon('chat', 18)} Message</a>
      <a class="btn" href="#/client/reserver/${d.id}">Réserver ${p.first_name}</a></div></div></div>`);
  root.querySelector('#fav').onclick = () => busy(null, async () => {
    const v = !ct.client_favorite; await api.updateContact(state.profile.id, d.id, { client_favorite: v }); ct.client_favorite = v;
    root.querySelector('#fav').style.color = v ? '#c8f04a' : '#fff'; toast(v ? 'Ajouté aux favoris' : 'Retiré des favoris');
  });
  root.querySelector('#report').onclick = () => reportSheet(api, d.id, shortName(p));
  api.loyaltyStatus(d.id, state.profile.id).then((ls) => { const el = root.querySelector('#loyal'); if (el && ctx.isCurrent()) mount(el, loyaltyCard(ls)); });
  root.querySelector('#block').onclick = () => toggleBlock(api, state.profile.id, d.id, 'client', !!ct?.blocked_by_client, p.first_name, () => location.reload());
  root.querySelector('#rm').onclick = async () => {
    if (!(await confirmSheet('Retirer ce chauffeur ?', `${p.first_name} n'apparaîtra plus dans vos chauffeurs. Votre historique est conservé. Vous pourrez le rajouter en scannant son QR code.`, { ok: 'Retirer', danger: true }))) return;
    busy(null, async () => { await api.updateContact(state.profile.id, d.id, { hidden_by_client: true, client_favorite: false }); toast('Chauffeur retiré'); go('/client/chauffeurs'); });
  };
}

// ---------------------------------------------------------------- Réservation (écran 3)
export async function book(ctx) {
  const { api, root, params, go } = ctx;
  const d = await api.getDriver(params.id);
  const p = d.profile;
  // heure proposée : dans 30 min, arrondie aux 5 minutes supérieures (ex. 10:58 → 11:00, pas 10:00)
  const now = new Date(Math.ceil((Date.now() + 30 * 60000) / 300000) * 300000);
  const maxSeats = Math.min(d.vehicle_seats || 4, 8);
  let pax = 1;
  mount(root, h`<div class="screen no-tabs">${topbar('Réserver une course')}
    <div class="card row">${avatar(p, { status: d.status })}<div class="grow"><b>${shortName(p)}</b>
      <div class="small muted">${[d.vehicle_type, d.vehicle_brand, d.vehicle_color].filter(Boolean).join(' · ') || 'Chauffeur VTC'}</div></div>
      <span class="pill ${d.status}">${STATUS_LABEL[d.status]}</span></div>
    <form id="f" style="margin-top:12px"><div class="card">
      <div class="route"><div><label class="field" style="margin:0"><span>Départ</span><input class="input" name="pickup_address" required minlength="3" maxlength="300" placeholder="Adresse de prise en charge" autocomplete="street-address"></label></div>
        <div style="margin-top:10px"><label class="field" style="margin:0"><span>Arrivée</span><input class="input" name="dropoff_address" required minlength="3" maxlength="300" placeholder="Destination"></label></div></div>
      <button type="button" class="link small" id="geo" style="padding:8px 0 0">📍 Utiliser ma position pour le départ</button>
    </div>
    <div class="card"><div class="row"><label class="field grow"><span>Date</span><input class="input" type="date" name="date" value="${isoDate(now)}" min="${isoDate(new Date())}" required></label>
      <label class="field grow"><span>Heure</span><input class="input" type="time" name="time" value="${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}" required></label></div>
      <span class="small bold muted">Passagers</span>
      <div class="counter" id="pax" style="margin:8px 0 14px;flex-wrap:wrap">${Array.from({ length: maxSeats }, (_, i) => h`<button type="button" data-n="${i + 1}" class="${i === 0 ? 'on' : ''}">${i + 1}</button>`)}</div>
      <label class="field"><span>Bagages</span><select class="input" name="luggage">${[0, 1, 2, 3, 4, 5, 6].map((n) => h`<option value="${n}">${n}</option>`)}</select></label>
      <label class="field"><span>Votre téléphone (obligatoire sur le bon de réservation)</span><input class="input" name="client_phone" type="tel" required minlength="6" maxlength="30" autocomplete="tel" value="${ctx.state.profile.phone || ''}"></label>
      <label class="field" style="margin:0"><span>Informations complémentaires</span><textarea class="input" name="notes" maxlength="1000" placeholder="N° de vol, siège enfant, point de rendez-vous…"></textarea></label></div>
    <div class="card flat small muted">💶 Le prix vous sera confirmé par ${p.first_name} lorsqu'il acceptera la course. Le paiement se fait directement auprès du chauffeur.</div>
    <div style="height:90px"></div>
    <div class="sticky-actions"><button class="btn" type="submit">Envoyer la demande à ${p.first_name}</button></div></form></div>`);
  root.querySelectorAll('#pax [data-n]').forEach((b) => (b.onclick = () => { pax = Number(b.dataset.n); root.querySelectorAll('#pax button').forEach((x) => x.classList.toggle('on', x === b)); }));
  root.querySelector('#geo').onclick = () => {
    if (!navigator.geolocation) return toast('Localisation indisponible', true);
    navigator.geolocation.getCurrentPosition((pos) => {
      root.querySelector('[name=pickup_address]').value = `Ma position (${pos.coords.latitude.toFixed(5)}, ${pos.coords.longitude.toFixed(5)})`;
    }, () => toast('Localisation refusée', true), { enableHighAccuracy: true, timeout: 10000 });
  };
  const f = root.querySelector('#f');
  f.onsubmit = (e) => {
    e.preventDefault();
    const v = formData(f);
    if (v.pickup_address.length < 3 || v.dropoff_address.length < 3) return toast('Indiquez le départ et la destination', true);
    const at = new Date(`${v.date}T${v.time}`);
    if (isNaN(at) || at < new Date(Date.now() - 5 * 60000)) return toast('Choisissez une date et une heure à venir', true);
    busy(f.querySelector('[type=submit]'), async () => {
      const b = await api.createBooking({ driver_id: d.id, pickup_address: v.pickup_address, dropoff_address: v.dropoff_address,
        pickup_at: at.toISOString(), passengers: pax, luggage: Number(v.luggage || 0), notes: v.notes || null, client_phone: v.client_phone });
      // le numéro saisi est aussi gardé dans le profil pour les prochaines réservations
      if (!ctx.state.profile.phone && v.client_phone) ctx.state.profile = await api.updateProfile({ phone: v.client_phone }).catch(() => ctx.state.profile);
      toast(`Demande envoyée à ${p.first_name}`);
      go(`/client/trajet/${b.id}`, true);
    });
  };
}

// ---------------------------------------------------------------- Mes trajets
export async function trips(ctx) {
  const { api, root, state } = ctx;
  const [all, quotes] = await Promise.all([api.listBookings(), api.listQuotes().catch(() => [])]);
  const openQuotes = quotes.filter((q) => q.status === 'sent');
  let tab = 'next';
  const draw = () => {
    const now = Date.now();
    const next = all.filter((b) => ['pending', 'accepted', 'in_progress'].includes(b.status));
    const past = all.filter((b) => !next.includes(b)).sort((a, b) => new Date(b.pickup_at) - new Date(a.pickup_at));
    const rows = tab === 'next' ? next : past;
    mount(root, h`<div class="screen"><div class="topbar"><h1>Mes trajets</h1></div>
      <div class="seg" style="margin-bottom:14px"><button data-t="next" class="${tab === 'next' ? 'on' : ''}">À venir (${next.length})</button>
        <button data-t="past" class="${tab === 'past' ? 'on' : ''}">Historique (${past.length})</button></div>
      ${openQuotes.length ? h`<div class="section-title">Devis à accepter</div><div class="list" style="margin-bottom:14px">${openQuotes.map((q) => h`<a class="item chev" href="#/client/devis/${q.id}">📝<div class="grow">
        <b>${q.number} · ${eur(q.amount_ttc)}</b><div class="small muted ellipsis">${q.pickup_address} → ${q.dropoff_address}</div></div></a>`)}</div>` : ''}
      ${rows.length ? h`<div class="list">${rows.map((b) => bookingRow(b, { as: 'client' }))}</div>`
        : empty(tab === 'next' ? '🗓️' : '🧾', tab === 'next' ? 'Aucun trajet prévu' : 'Aucun trajet passé', tab === 'next' ? 'Réservez un de vos chauffeurs depuis l\'onglet Chauffeurs.' : '')}
    </div>${tabbar('client', 'trajets', state.badges)}`);
    root.querySelectorAll('[data-t]').forEach((b) => (b.onclick = () => { tab = b.dataset.t; draw(); }));
    void now;
  };
  draw();
}

const STEPS = ['pending', 'accepted', 'in_progress', 'completed'];
export async function trip(ctx) {
  const { api, root, params } = ctx;
  const draw = async () => {
    const b = await api.getBooking(params.id);
    const invoices = b.status === 'completed' ? (await api.listInvoices()).filter((i) => i.booking_id === b.id) : [];
    const p = b.driver?.profile || { id: null, first_name: 'Chauffeur', last_name: 'supprimé' };
    const idx = STEPS.indexOf(b.status);
    mount(root, h`<div class="screen no-tabs">${topbar('Ma course')}
      <div class="card ${b.status === 'accepted' ? 'lime' : ''}">
        <div class="row between"><h2>${{ pending: `En attente de ${p.first_name}`, accepted: 'Course confirmée', refused: 'Demande refusée', cancelled: 'Course annulée', in_progress: 'Course en cours', completed: 'Course terminée' }[b.status]}</h2>
          <span class="pill ${b.status}">${BOOKING_LABEL[b.status]}</span></div>
        ${idx >= 0 ? h`<div class="row" style="margin-top:12px;gap:6px">${STEPS.map((s, i) => h`<i style="flex:1;height:5px;border-radius:9px;background:${i <= idx ? 'var(--navy)' : '#dfe3ea'}"></i>`)}</div>` : ''}
        ${b.driver_message ? h`<p style="margin:12px 0 0">💬 ${p.first_name} : « ${b.driver_message} »</p>` : ''}
      </div>
      ${b.driver ? h`<a class="card row" href="#/client/chauffeur/${b.driver_id}" style="text-decoration:none">${avatar(p, { status: b.driver.status })}
        <div class="grow"><b>${shortName(p)}</b><div class="small muted">${[b.driver.vehicle_brand, b.driver.vehicle_model, b.driver.vehicle_color].filter(Boolean).join(' · ')}</div></div></a>` : h`<div class="card flat small muted">Ce chauffeur a supprimé son compte.</div>`}
      <div class="card"><div class="route"><div><small>Départ</small>${b.pickup_address}</div><div><small>Arrivée</small>${b.dropoff_address}</div></div>
        <dl class="kv" style="margin-top:14px"><dt>Date</dt><dd>${dateTime(b.pickup_at)}</dd><dt>Passagers</dt><dd>${b.passengers}</dd>
          <dt>Bagages</dt><dd>${b.luggage}</dd><dt>Prix</dt><dd>${b.price != null ? eur(b.price) : 'À confirmer'}</dd></dl>
        ${b.notes ? h`<p class="small muted" style="margin-bottom:0">Note : ${b.notes}</p>` : ''}</div>
      ${['accepted', 'in_progress'].includes(b.status) ? h`<button class="btn sos" id="sos">🚨 SOS</button>` : ''}
      ${b.driver_id ? h`<div class="center" style="margin-top:6px"><button class="link small" id="report">Signaler un problème avec ce chauffeur</button></div>` : ''}
      ${invoices.map((i) => h`<a class="card row" href="#/client/facture/${i.id}" style="text-decoration:none">${icon('doc')}<div class="grow"><b>${i.kind === 'credit_note' ? 'Avoir' : 'Facture'} ${i.number}</b><div class="small muted">${eur(i.total_ttc)}</div></div></a>`)}
      <div style="height:90px"></div>
      <div class="sticky-actions"><div class="btn-row">
        ${['pending', 'accepted'].includes(b.status) ? h`<button class="btn ghost shrink" id="cancel">Annuler</button>` : ''}
        ${b.driver_id ? h`<a class="btn" href="#/chat/${b.client_id}/${b.driver_id}">${icon('chat', 18)} Écrire à ${p.first_name}</a>` : ''}
        ${b.driver_id && ['completed', 'refused', 'cancelled'].includes(b.status) ? h`<a class="btn lime" href="#/client/reserver/${b.driver_id}">Réserver à nouveau</a>` : ''}</div></div></div>`);
    root.querySelector('#sos')?.addEventListener('click', () => sosSheet(api, b,
      `Course avec ${p.first_name}${b.driver?.vehicle_plate ? ` (${[b.driver.vehicle_brand, b.driver.vehicle_model, b.driver.vehicle_plate].filter(Boolean).join(' ')})` : ''}, départ ${b.pickup_address}`));
    root.querySelector('#report')?.addEventListener('click', () => reportSheet(api, b.driver_id, shortName(p), b.id));
    root.querySelector('#cancel')?.addEventListener('click', async () => {
      if (await confirmSheet('Annuler cette course ?', `${p.first_name} sera prévenu immédiatement.`, { ok: 'Annuler la course', danger: true })) {
        busy(null, async () => { await api.updateBooking(b.id, { status: 'cancelled' }); toast('Course annulée'); draw(); });
      }
    });
  };
  await draw();
  const onChange = (e) => { if ((e.detail?.resync || e.detail?.new?.id === params.id) && ctx.isCurrent()) draw(); };
  window.addEventListener('vtc:bookings', onChange);
  return () => window.removeEventListener('vtc:bookings', onChange);
}

// ---------------------------------------------------------------- Profil client
export async function profile(ctx) {
  const { api, root, state } = ctx;
  const p = state.profile;
  const invoices = await api.listInvoices();
  mount(root, h`<div class="screen"><div class="topbar"><h1>Mon profil</h1></div>
    <form id="f"><div class="card center"><label style="cursor:pointer;display:inline-block">${avatar(p, { size: 'lg' })}<input type="file" accept="image/*" id="ph" hidden>
      <div class="link small">Changer la photo</div></label></div>
    <div class="card"><div class="row"><label class="field grow"><span>Prénom</span><input class="input" name="first_name" value="${p.first_name}" maxlength="80"></label>
      <label class="field grow"><span>Nom</span><input class="input" name="last_name" value="${p.last_name}" maxlength="80"></label></div>
      <label class="field"><span>Téléphone</span><input class="input" name="phone" type="tel" value="${p.phone || ''}" maxlength="30"></label>
      <label class="field"><span>E-mail</span><input class="input" value="${p.email || ''}" disabled></label>
      <button class="btn" type="submit">Enregistrer</button></div></form>
    <div class="section-title">Mes factures</div>
    ${invoices.length ? h`<div class="list">${invoices.map((i) => h`<a class="item chev" href="#/client/facture/${i.id}">${icon('doc')}<div class="grow"><b>${i.kind === 'credit_note' ? 'Avoir' : 'Facture'} ${i.number}</b>
      <div class="small muted">${i.issue_date} · ${eur(i.total_ttc)}</div></div></a>`)}</div>` : h`<div class="card flat small muted">Vos factures apparaîtront ici lorsque vos chauffeurs les émettront.</div>`}
    <div class="section-title">Réglages</div>
    <div class="list"><button class="item" id="notif">🔔 <div class="grow"><b>Notifications</b><div class="small muted" data-notif-state>${'Notification' in window && Notification.permission === 'granted' ? 'Activées sur cet appareil' : 'Appuyez pour les activer'}</div></div></button>
      <a class="item chev" href="#/securite">🛡️ <div class="grow"><b>Sécurité</b><div class="small muted">SOS, contacts de confiance, signalements</div></div></a>
      <a class="item chev" href="#/client/sauvegarde">💾 <div class="grow"><b>Mes données</b><div class="small muted">Copie, suppression du compte</div></div></a>
      ${state.admin ? h`<a class="item chev" href="#/admin">🛡️ <div class="grow"><b>Administration</b></div></a>` : ''}
      <a class="item chev" href="#/confidentialite">🔒 <div class="grow"><b>Confidentialité et conditions</b></div></a>
      <button class="item" id="out">${icon('logout', 20)} <div class="grow"><b style="color:var(--red)">Se déconnecter</b></div></button></div>
    <p class="center tiny faint" style="margin-top:18px">Version ${APP_VERSION}</p>
  </div>${tabbar('client', 'profil', state.badges)}`);
  const f = root.querySelector('#f');
  f.onsubmit = (e) => { e.preventDefault(); const v = formData(f);
    busy(f.querySelector('[type=submit]'), async () => { state.profile = await api.updateProfile({ first_name: v.first_name, last_name: v.last_name, phone: v.phone || null }); toast('Profil enregistré'); }); };
  root.querySelector('#ph').onchange = (e) => busy(null, async () => {
    const file = e.target.files[0]; if (!file) return;
    const url = await api.uploadPhoto(await resizeImage(file, 512), 'avatar');
    state.profile = await api.updateProfile({ avatar_url: url }); toast('Photo enregistrée'); profile(ctx);
  });
  root.querySelector('#notif').onclick = () => askNotifications(api);
  root.querySelector('#out').onclick = async () => { if (await confirmSheet('Se déconnecter ?', '', { ok: 'Se déconnecter' })) api.signOut(); };
  void dateLong; void sheet; void raw;
}
