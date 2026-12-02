// Outils professionnels du chauffeur : grille tarifaire, devis, fidélité, page professionnelle.
// Chaque outil vérifie son accès (centre de tarification de l'administrateur) ; la base le vérifie aussi.
import { h, mount, busy, toast, icon, topbar, sheet, confirmSheet, empty, fullName, download } from '../ui.js';
import { eur, dateShort, dateTime, isoDate } from '../lib/format.js';
import { estimate } from '../lib/pricing.js';
import { PUBLIC_URL } from '../config.js';

const QUOTE_STATUS = { draft: ['Brouillon', 'pending'], sent: ['Envoyé', 'accepted'], accepted: ['Accepté', 'completed'], refused: ['Refusé', 'cancelled'], cancelled: ['Retiré', 'cancelled'] };
const REASON = { formule_requise: 'Cet outil fait partie d\'une formule payante.', desactive: 'Cet outil est momentanément désactivé par l\'équipe.' };

/** Écran « outil indisponible » si le service n'est pas accessible pour ce compte */
async function gate(ctx, key, title) {
  const a = await ctx.api.serviceAccess(key);
  if (a.available) return true;
  mount(ctx.root, h`<div class="screen no-tabs">${topbar(title)}<div class="card flat">${empty('🔒', 'Outil non disponible', REASON[a.reason] || 'Accès non disponible.')}</div>
    ${a.reason === 'formule_requise' ? h`<a class="btn" href="#/chauffeur/abonnement">Voir les formules</a>` : h`<p class="hint">Contactez l'équipe Mon Chauffeur pour l'activer.</p>`}</div>`);
  return false;
}
const n = (v) => (v === '' || v == null ? 0 : Number(String(v).replace(',', '.')));

// ---------------------------------------------------------------- Grille tarifaire
const GRID_FIELDS = [
  ['base_fare', 'Prise en charge (€)', '5'], ['per_km', 'Prix au kilomètre (€)', '1,80'], ['per_min', 'Prix à la minute (€)', '0,40'],
  ['minimum_fare', 'Course minimum (€)', '15'], ['night_pct', 'Majoration nuit 21 h – 6 h (%)', '20'], ['weekend_pct', 'Majoration week-end et jours fériés (%)', '10'],
  ['extra_passenger', 'Par passager au-delà de 4 (€)', '5'], ['luggage_fee', 'Par bagage au-delà de 2 (€)', '2'],
];
export async function pricingGrid(ctx) {
  const { api, root } = ctx;
  if (!(await gate(ctx, 'pricing_grid', 'Mes tarifs'))) return;
  let [grid, flats] = await Promise.all([api.getPricing(), api.listFlatRates()]);
  grid = grid || {};
  const draw = () => {
    mount(root, h`<div class="screen no-tabs">${topbar('Mes tarifs')}
      <form class="card" id="grid"><h3>Ma grille</h3>
        <div class="grid2">${GRID_FIELDS.map(([k, label, ph]) => h`<label class="field"><span>${label}</span>
          <input class="input" name="${k}" inputmode="decimal" placeholder="${ph}" value="${grid[k] != null && Number(grid[k]) !== 0 ? String(grid[k]).replace('.', ',') : ''}"></label>`)}</div>
        <button class="btn" type="submit">Enregistrer ma grille</button></form>
      <div class="card"><h3>Simulateur</h3>
        <div class="grid2"><label class="field"><span>Distance (km)</span><input class="input" id="km" inputmode="decimal" value="20"></label>
          <label class="field"><span>Durée (min)</span><input class="input" id="min" inputmode="numeric" value="25"></label></div>
        <label class="field"><span>Date et heure</span><input class="input" id="at" type="datetime-local"></label>
        <div id="sim"></div></div>
      <div class="section-title">Forfaits (trajets à prix fixe)</div>
      ${flats.length ? h`<div class="list">${flats.map((f) => h`<div class="item"><div class="grow"><b>${f.label}</b></div><b>${eur(f.price)}</b>
        <button class="icon-btn" data-del="${f.id}" aria-label="Supprimer">${icon('trash', 18)}</button></div>`)}</div>` : h`<div class="card flat small muted">Ex. « Gare Saint-Charles → Aéroport » à 60 €.</div>`}
      <form class="card" id="flat"><div class="grid2"><label class="field"><span>Trajet</span><input class="input" name="label" required minlength="2" maxlength="80" placeholder="Centre → Aéroport"></label>
        <label class="field"><span>Prix TTC (€)</span><input class="input" name="price" required inputmode="decimal"></label></div>
        <button class="btn ghost" type="submit">Ajouter ce forfait</button></form>
      <p class="hint">Vos tarifs servent à préremplir vos prix et vos devis. Ils ne sont visibles des clients que si vous les publiez sur votre page professionnelle.</p>
    </div>`);
    const at = root.querySelector('#at');
    const d = new Date(Date.now() + 864e5); d.setMinutes(0, 0, 0);
    at.value = new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 16);
    const sim = () => {
      const r = estimate(grid, { km: n(root.querySelector('#km').value), minutes: n(root.querySelector('#min').value), at: new Date(at.value || Date.now()) });
      mount(root.querySelector('#sim'), h`<dl class="kv">${r.lines.map((l) => h`<dt>${l.label}</dt><dd>${eur(l.amount)}</dd>`)}<dt><b>Total TTC</b></dt><dd><b>${eur(r.total)}</b></dd></dl>`);
    };
    ['km', 'min', 'at'].forEach((id) => root.querySelector('#' + id).addEventListener('input', sim));
    sim();
    const g = root.querySelector('#grid');
    g.onsubmit = (e) => { e.preventDefault(); busy(g.querySelector('button'), async () => {
      const v = Object.fromEntries(GRID_FIELDS.map(([k]) => [k, n(g[k].value)]));
      if (Object.values(v).some((x) => Number.isNaN(x) || x < 0)) throw new Error('Vérifiez les montants (nombres positifs)');
      grid = await api.savePricing(v); toast('Grille enregistrée'); draw();
    }); };
    const f = root.querySelector('#flat');
    f.onsubmit = (e) => { e.preventDefault(); busy(f.querySelector('button'), async () => {
      const price = n(f.price.value); if (Number.isNaN(price) || price <= 0) throw new Error('Indiquez un prix');
      await api.addFlatRate(f.label.value.trim(), price); flats = await api.listFlatRates(); toast('Forfait ajouté'); draw();
    }); };
    root.querySelectorAll('[data-del]').forEach((b) => (b.onclick = () => busy(null, async () => { await api.deleteFlatRate(b.dataset.del); flats = await api.listFlatRates(); draw(); })));
  };
  draw();
}

/** Calculateur rapide (fiche d'acceptation, devis) : renvoie le prix choisi via onPick */
export async function priceHelper(api, container, onPick) {
  const [grid, flats] = await Promise.all([api.getPricing().catch(() => null), api.listFlatRates().catch(() => [])]);
  if (!grid && !flats.length) return;
  mount(container, h`<details class="card flat" style="margin:10px 0"><summary class="small"><b>Calculer avec mes tarifs</b></summary>
    ${flats.length ? h`<div class="chips" style="margin-top:10px">${flats.map((f) => h`<button type="button" class="chip" data-p="${f.price}">${f.label} · ${eur(f.price)}</button>`)}</div>` : ''}
    ${grid ? h`<div class="grid2" style="margin-top:10px"><label class="field"><span>km</span><input class="input" data-k="km" inputmode="decimal"></label>
      <label class="field"><span>min</span><input class="input" data-k="min" inputmode="numeric"></label></div>
      <button type="button" class="btn ghost small" data-calc>Calculer</button><div class="small muted" data-out></div>` : ''}</details>`);
  container.querySelectorAll('[data-p]').forEach((b) => (b.onclick = () => onPick(Number(b.dataset.p))));
  container.querySelector('[data-calc]')?.addEventListener('click', () => {
    const r = estimate(grid, { km: n(container.querySelector('[data-k=km]').value), minutes: n(container.querySelector('[data-k=min]').value), at: container.dataset.at || new Date() });
    container.querySelector('[data-out]').textContent = r.lines.map((l) => `${l.label} : ${eur(l.amount)}`).join(' · ');
    onPick(r.total);
  });
}

// ---------------------------------------------------------------- Devis (chauffeur)
export async function quotes(ctx) {
  const { api, root } = ctx;
  if (!(await gate(ctx, 'quotes', 'Devis'))) return;
  const list = await api.listQuotes();
  mount(root, h`<div class="screen no-tabs">${topbar('Devis', { right: h`<a class="icon-btn" href="#/chauffeur/devis/nouveau" aria-label="Nouveau devis">${icon('plus')}</a>` })}
    <a class="btn" href="#/chauffeur/devis/nouveau">${icon('plus', 18)} Nouveau devis</a>
    ${list.length ? h`<div class="list" style="margin-top:14px">${list.map((q) => h`<a class="item chev" href="#/chauffeur/devis/${q.id}"><div class="grow">
      <b>${q.number || 'Brouillon'} · ${q.client_name || 'Client à choisir'}</b><div class="small muted ellipsis">${q.pickup_address} → ${q.dropoff_address}</div>
      <div class="tiny faint">${dateTime(q.pickup_at)} · valable jusqu'au ${dateShort(q.valid_until)}</div></div>
      <div class="col" style="align-items:flex-end;gap:4px"><b>${eur(q.amount_ttc)}</b><span class="pill ${QUOTE_STATUS[q.status][1]}">${QUOTE_STATUS[q.status][0]}</span></div></a>`)}</div>`
      : h`<div class="card flat" style="margin-top:14px">${empty('📝', 'Aucun devis', 'Proposez un prix ferme pour un transfert, un mariage, une mise à disposition… Le client l\'accepte en un geste.')}</div>`}
  </div>`);
}

export async function quoteEditor(ctx) {
  const { api, root, params, go, state } = ctx;
  if (!(await gate(ctx, 'quotes', 'Devis'))) return;
  const isNew = params.id === 'nouveau';
  const [q, clients, priv] = await Promise.all([isNew ? null : api.getQuote(params.id), api.listMyClients(), api.getDriverPrivate().catch(() => ({}))]);
  const local = (d) => { const x = new Date(d); return new Date(x.getTime() - x.getTimezoneOffset() * 6e4).toISOString().slice(0, 16); };
  if (q && q.status !== 'draft') {
    mount(root, h`<div class="screen no-tabs">${topbar(`Devis ${q.number}`)}
      <div class="card"><div class="row between"><b>${q.client_name}</b><span class="pill ${QUOTE_STATUS[q.status][1]}">${QUOTE_STATUS[q.status][0]}</span></div>
        <div class="route" style="margin-top:12px"><div><small>Départ</small>${q.pickup_address}</div><div><small>Arrivée</small>${q.dropoff_address}</div></div>
        <dl class="kv" style="margin-top:12px"><dt>Date</dt><dd>${dateTime(q.pickup_at)}</dd><dt>Passagers</dt><dd>${q.passengers}</dd><dt>Bagages</dt><dd>${q.luggage}</dd>
          <dt>Montant TTC</dt><dd><b>${eur(q.amount_ttc)}</b></dd><dt>Valable jusqu'au</dt><dd>${dateShort(q.valid_until)}</dd><dt>Envoyé le</dt><dd>${dateShort(q.sent_at)}</dd></dl>
        ${q.details ? h`<p class="small" style="white-space:pre-wrap">${q.details}</p>` : ''}
        ${q.refusal_reason ? h`<div class="banner danger small">Motif du refus : ${q.refusal_reason}</div>` : ''}</div>
      ${q.booking_id ? h`<a class="btn" href="#/chauffeur/demande/${q.booking_id}">Voir la course</a>` : ''}
      ${q.status === 'sent' ? h`<button class="btn ghost" id="cancel">Retirer le devis</button>` : ''}
      <button class="btn ghost" id="pdf" style="margin-top:8px">${icon('download', 18)} PDF du devis</button></div>`);
    root.querySelector('#cancel')?.addEventListener('click', async () => {
      if (await confirmSheet('Retirer ce devis ?', 'Le client ne pourra plus l\'accepter.', { ok: 'Retirer', danger: true })) busy(null, async () => { await api.cancelQuote(q.id); toast('Devis retiré'); ctx.reload?.() || location.reload(); });
    });
    root.querySelector('#pdf').onclick = (e) => busy(e.target, async () => download(`devis-${q.number}.pdf`, await quotePdfBlob(q, priv, state.profile)));
    return;
  }
  const d = q || { pickup_at: new Date(Date.now() + 7 * 864e5).toISOString(), passengers: 1, luggage: 0, valid_until: isoDate(new Date(Date.now() + 15 * 864e5)), vat_rate: priv.vat_regime === 'tva' ? Number(priv.vat_rate) : 0 };
  mount(root, h`<div class="screen no-tabs">${topbar(isNew ? 'Nouveau devis' : 'Devis (brouillon)')}
    <form class="card" id="f">
      <label class="field"><span>Client</span><select class="input" name="client_id" required><option value="">— Choisir —</option>
        ${clients.filter((c) => c.client).map((c) => h`<option value="${c.client.id}" ${c.client.id === d.client_id ? 'selected' : ''}>${fullName(c.client)}</option>`)}</select></label>
      <label class="field"><span>Départ</span><input class="input" name="pickup_address" required minlength="3" maxlength="300" value="${d.pickup_address || ''}"></label>
      <label class="field"><span>Arrivée</span><input class="input" name="dropoff_address" required minlength="3" maxlength="300" value="${d.dropoff_address || ''}"></label>
      <label class="field"><span>Date et heure</span><input class="input" name="pickup_at" type="datetime-local" required value="${local(d.pickup_at)}"></label>
      <div class="grid2"><label class="field"><span>Passagers</span><input class="input" name="passengers" type="number" min="1" max="8" value="${d.passengers}"></label>
        <label class="field"><span>Bagages</span><input class="input" name="luggage" type="number" min="0" max="10" value="${d.luggage}"></label></div>
      <div id="helper"></div>
      <div class="grid2"><label class="field"><span>Montant TTC (€)</span><input class="input" name="amount_ttc" required inputmode="decimal" value="${d.amount_ttc ?? ''}"></label>
        <label class="field"><span>Valable jusqu'au</span><input class="input" name="valid_until" type="date" required value="${d.valid_until}"></label></div>
      <label class="field"><span>Détails (prestations incluses, conditions)</span><textarea class="input" name="details" rows="3" maxlength="1000">${d.details || ''}</textarea></label>
      <div class="btn-row"><button class="btn ghost" type="submit" name="act" value="save">Enregistrer</button><button class="btn" type="submit" name="act" value="send">Envoyer au client</button></div>
      ${!isNew ? h`<button class="link small" type="button" id="del" style="color:var(--red);margin-top:12px">Supprimer le brouillon</button>` : ''}
    </form></div>`);
  const f = root.querySelector('#f');
  const helper = root.querySelector('#helper');
  helper.dataset.at = new Date(f.pickup_at.value).toISOString();
  priceHelper(api, helper, (p) => { f.amount_ttc.value = String(p).replace('.', ','); });
  f.onsubmit = (e) => {
    e.preventDefault();
    const act = e.submitter?.value || 'save';
    busy(e.submitter, async () => {
      const amount = n(f.amount_ttc.value);
      if (Number.isNaN(amount) || amount <= 0) throw new Error('Indiquez le montant du devis');
      const at = new Date(f.pickup_at.value);
      if (!(at > new Date())) throw new Error('La date de la course doit être dans le futur');
      const saved = await api.saveQuote({ ...(q ? { id: q.id } : {}), client_id: f.client_id.value || null, pickup_address: f.pickup_address.value.trim(),
        dropoff_address: f.dropoff_address.value.trim(), pickup_at: at.toISOString(), passengers: Number(f.passengers.value) || 1, luggage: Number(f.luggage.value) || 0,
        amount_ttc: amount, valid_until: f.valid_until.value, details: f.details.value.trim() || null, vat_rate: d.vat_rate || 0 });
      if (act === 'send') { const num = await api.sendQuote(saved.id); toast(`Devis ${num} envoyé — le client est prévenu`); }
      else toast('Brouillon enregistré');
      go(`/chauffeur/devis/${saved.id}`, true);
    });
  };
  root.querySelector('#del')?.addEventListener('click', async () => {
    if (await confirmSheet('Supprimer ce brouillon ?', '', { ok: 'Supprimer', danger: true })) busy(null, async () => { await api.deleteQuote(q.id); go('/chauffeur/devis', true); });
  });
}

/** PDF simple du devis (mentions : vendeur, client, prestation, prix, validité) */
async function quotePdfBlob(q, priv, profile) {
  const { getPDFLib } = await import('../lib/xlsx.js');
  const PDFLib = await getPDFLib();
  const { PDFDocument, StandardFonts, rgb } = PDFLib;
  const doc = await PDFDocument.create();
  const page = doc.addPage([595.28, 841.89]);
  const font = await doc.embedFont(StandardFonts.Helvetica), bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const cs = new Set(font.getCharacterSet());
  const clean = (t) => String(t ?? '').replace(/[  ]/g, ' ').replace(/→/g, '->').split('').map((c) => (cs.has(c.codePointAt(0)) ? c : '?')).join('');
  let y = 790;
  const text = (t, { size = 11, b = false, x = 48, color = rgb(0.06, 0.09, 0.16) } = {}) => { page.drawText(clean(t), { x, y, size, font: b ? bold : font, color }); y -= size + 7; };
  text(`DEVIS ${q.number}`, { size: 20, b: true }); y -= 6;
  text(priv.legal_name || fullName(profile), { b: true });
  if (priv.address_line) text(`${priv.address_line}, ${priv.postal_code || ''} ${priv.city || ''}`);
  if (priv.siret) text(`SIRET ${priv.siret}${priv.evtc_number ? ` · Registre VTC ${priv.evtc_number}` : ''}`);
  if (profile.phone) text(`Tél. ${profile.phone}`);
  y -= 10; text('Client', { b: true }); text(q.client_name);
  y -= 10; text('Prestation', { b: true });
  text(`Transport de personnes en VTC sur réservation préalable — ${dateTime(q.pickup_at)}`);
  text(`Départ : ${q.pickup_address}`); text(`Arrivée : ${q.dropoff_address}`);
  text(`${q.passengers} passager(s), ${q.luggage} bagage(s)`);
  if (q.details) String(q.details).match(/.{1,95}(\s|$)/g)?.forEach((l) => text(l.trim(), { size: 10 }));
  y -= 10; text(`Montant TTC : ${eur(q.amount_ttc)}`, { size: 16, b: true });
  text(priv.vat_regime === 'franchise' ? 'TVA non applicable, art. 293 B du CGI.' : `Dont TVA ${q.vat_rate} %.`, { size: 10 });
  text(`Devis émis le ${dateShort(q.sent_at)}, valable jusqu'au ${dateShort(q.valid_until)}.`, { size: 10 });
  text('Bon pour accord : acceptation dans l\'application Mon Chauffeur.', { size: 10 });
  return new Blob([await doc.save()], { type: 'application/pdf' });
}

// ---------------------------------------------------------------- Devis (client)
export async function clientQuote(ctx) {
  const { api, root, params, state, go } = ctx;
  const q = await api.getQuote(params.id);
  const expired = q.status === 'sent' && q.valid_until < isoDate(new Date());
  mount(root, h`<div class="screen no-tabs">${topbar(`Devis ${q.number}`)}
    <div class="card lime"><div class="small">Montant proposé</div><b style="font-size:28px">${eur(q.amount_ttc)}</b>
      <div class="small">Valable jusqu'au ${dateShort(q.valid_until)}${expired ? ' — expiré' : ''}</div></div>
    <div class="card"><div class="route"><div><small>Départ</small>${q.pickup_address}</div><div><small>Arrivée</small>${q.dropoff_address}</div></div>
      <dl class="kv" style="margin-top:12px"><dt>Date</dt><dd>${dateTime(q.pickup_at)}</dd><dt>Passagers</dt><dd>${q.passengers}</dd><dt>Bagages</dt><dd>${q.luggage}</dd>
        <dt>Statut</dt><dd>${QUOTE_STATUS[q.status][0]}</dd></dl>
      ${q.details ? h`<p class="small" style="white-space:pre-wrap;margin-bottom:0">${q.details}</p>` : ''}</div>
    ${q.booking_id ? h`<a class="btn" href="#/client/trajet/${q.booking_id}">Voir ma course</a>` : ''}
    ${q.status === 'sent' && !expired ? h`<div style="height:90px"></div><div class="sticky-actions"><div class="btn-row">
      <button class="btn ghost shrink" id="no">Refuser</button><button class="btn" id="yes">Accepter le devis</button></div></div>` : ''}
  </div>`);
  root.querySelector('#yes')?.addEventListener('click', () => {
    const s = sheet(h`<h2>Accepter le devis</h2><p class="small muted">Votre demande de course est envoyée au chauffeur au prix de ${eur(q.amount_ttc)}.</p>
      <label class="field"><span>Votre téléphone (obligatoire sur le bon de réservation)</span><input class="input" id="ph" type="tel" value="${state.profile.phone || ''}"></label>
      <button class="btn" id="ok">Confirmer</button>`);
    s.el.querySelector('#ok').onclick = (e) => busy(e.target, async () => {
      const phone = s.el.querySelector('#ph').value.trim();
      if (!phone) throw new Error('Indiquez votre numéro de téléphone');
      const bid = await api.answerQuote(q.id, true, phone);
      s.close(); toast('Devis accepté — demande envoyée au chauffeur'); go(`/client/trajet/${bid}`, true);
    });
  });
  root.querySelector('#no')?.addEventListener('click', () => {
    const s = sheet(h`<h2>Refuser le devis</h2><label class="field"><span>Motif (facultatif)</span><input class="input" id="r" maxlength="500"></label><button class="btn danger" id="ok">Refuser</button>`);
    s.el.querySelector('#ok').onclick = (e) => busy(e.target, async () => { await api.answerQuote(q.id, false, null, s.el.querySelector('#r').value.trim()); s.close(); toast('Devis refusé'); go('/client/trajets', true); });
  });
}

// ---------------------------------------------------------------- Fidélité (chauffeur)
export async function loyalty(ctx) {
  const { api, root } = ctx;
  if (!(await gate(ctx, 'loyalty', 'Fidélité'))) return;
  const p = (await api.getLoyaltyProgram()) || { enabled: false, rides_required: 10, reward_type: 'percent', reward_value: 10 };
  mount(root, h`<div class="screen no-tabs">${topbar('Programme de fidélité')}
    <form class="card" id="f">
      <label class="row" style="gap:10px"><input type="checkbox" name="enabled" ${p.enabled ? 'checked' : ''} style="width:22px;height:22px"><b>Activer le programme</b></label>
      <label class="field" style="margin-top:12px"><span>Nombre de courses pour obtenir une récompense</span><input class="input" name="rides" type="number" min="2" max="50" value="${p.rides_required}"></label>
      <div class="grid2"><label class="field"><span>Récompense</span><select class="input" name="type"><option value="percent" ${p.reward_type === 'percent' ? 'selected' : ''}>Réduction en %</option><option value="amount" ${p.reward_type === 'amount' ? 'selected' : ''}>Réduction en €</option></select></label>
        <label class="field"><span>Valeur</span><input class="input" name="value" inputmode="decimal" value="${String(p.reward_value).replace('.', ',')}"></label></div>
      <button class="btn" type="submit">Enregistrer</button></form>
    <div class="card flat small muted">Vos clients voient leur progression sur votre fiche. Quand un client a droit à sa récompense, un bouton apparaît sur sa course acceptée : un geste et le prix est réduit.</div>
  </div>`);
  const f = root.querySelector('#f');
  f.onsubmit = (e) => { e.preventDefault(); busy(f.querySelector('button'), async () => {
    const value = n(f.value.value);
    if (!(value > 0) || (f.type.value === 'percent' && value > 100)) throw new Error('Valeur de récompense invalide');
    await api.saveLoyaltyProgram({ enabled: f.enabled.checked, rides_required: Number(f.rides.value), reward_type: f.type.value, reward_value: value });
    toast('Programme enregistré');
  }); };
}

/** Carte « fidélité » (fiche chauffeur côté client) */
export function loyaltyCard(st) {
  if (!st?.enabled) return '';
  const reward = st.reward_type === 'percent' ? `${Number(st.reward_value)} % de réduction` : `${eur(st.reward_value)} de réduction`;
  return h`<div class="card ${st.reward_available ? 'lime' : ''}"><div class="row between"><b>🎁 Fidélité</b><span class="small">${st.progress}/${st.rides_required} courses</span></div>
    <div class="row" style="gap:4px;margin-top:10px">${Array.from({ length: st.rides_required }, (_, i) => h`<i style="flex:1;height:6px;border-radius:6px;background:${i < st.progress ? 'var(--navy)' : '#dfe3ea'}"></i>`)}</div>
    <div class="small" style="margin-top:8px">${st.reward_available ? `Récompense disponible : ${reward} sur votre prochaine course !` : `Encore ${st.rides_required - st.progress} course(s) pour obtenir ${reward}.`}</div></div>`;
}

// ---------------------------------------------------------------- Page professionnelle (réglages)
export async function proPageSettings(ctx) {
  const { api, root, state } = ctx;
  if (!(await gate(ctx, 'pro_page', 'Page professionnelle'))) return;
  const d = state.driver;
  const url = `${PUBLIC_URL}#/d/${d.public_code}`;
  mount(root, h`<div class="screen no-tabs">${topbar('Page professionnelle')}
    <form class="card" id="f">
      <label class="row" style="gap:10px"><input type="checkbox" name="on" ${d.pro_page_enabled ? 'checked' : ''} style="width:22px;height:22px"><b>Publier ma page professionnelle</b></label>
      <label class="field" style="margin-top:12px"><span>Zone desservie</span><input class="input" name="zone" maxlength="120" placeholder="Marseille, Aix, aéroport" value="${d.pro_zone || ''}"></label>
      <label class="row" style="gap:10px"><input type="checkbox" name="prices" ${d.pro_show_prices ? 'checked' : ''} style="width:22px;height:22px"><span>Afficher mes forfaits et ma grille</span></label>
      <button class="btn" type="submit" style="margin-top:12px">Enregistrer</button></form>
    <div class="card"><b>Adresse de votre page</b><p class="small ellipsis">${url}</p>
      <div class="btn-row"><a class="btn ghost small" href="#/d/${d.public_code}">Aperçu</a><button class="btn ghost small" id="copy">Copier le lien</button></div></div>
    <p class="hint">La page reprend votre carte de visite (photo, véhicule, langues) et ajoute votre zone, vos forfaits et votre programme de fidélité. Votre téléphone, votre adresse et votre SIRET n'y figurent jamais.</p>
  </div>`);
  const f = root.querySelector('#f');
  f.onsubmit = (e) => { e.preventDefault(); busy(f.querySelector('button'), async () => {
    ctx.state.driver = await api.updateDriver({ pro_page_enabled: f.on.checked, pro_show_prices: f.prices.checked, pro_zone: f.zone.value.trim() || null });
    toast('Page enregistrée');
  }); };
  root.querySelector('#copy').onclick = async () => { try { await navigator.clipboard.writeText(url); toast('Lien copié'); } catch { toast(url); } };
}

/** Bloc ajouté à la carte publique (#/d/CODE) quand la page pro est publiée */
export function proPageBlock(p) {
  if (!p?.enabled) return '';
  const grid = p.prices?.grid, flat = p.prices?.flat || [];
  return h`${p.zone ? h`<div class="card"><b>Zone desservie</b><p class="small" style="margin:6px 0 0">${p.zone}</p></div>` : ''}
    ${flat.length ? h`<div class="section-title">Forfaits</div><div class="list">${flat.map((f) => h`<div class="item"><div class="grow">${f.label}</div><b>${eur(f.price)}</b></div>`)}</div>` : ''}
    ${grid ? h`<div class="card small"><b>Tarifs indicatifs</b><div class="muted">Prise en charge ${eur(grid.base_fare)} · ${eur(grid.per_km)}/km${Number(grid.per_min) ? ` · ${eur(grid.per_min)}/min` : ''}${Number(grid.minimum_fare) ? ` · minimum ${eur(grid.minimum_fare)}` : ''}${Number(grid.night_pct) ? ` · nuit +${Number(grid.night_pct)} %` : ''}</div></div>` : ''}
    ${p.loyalty ? h`<div class="card lime small"><b>🎁 Programme de fidélité</b><div>${p.loyalty.reward_type === 'percent' ? `${Number(p.loyalty.reward_value)} %` : eur(p.loyalty.reward_value)} de réduction toutes les ${p.loyalty.rides_required} courses.</div></div>` : ''}
    ${p.legal?.name ? h`<p class="hint">${p.legal.name}${p.legal.city ? ` · ${p.legal.city}` : ''}${p.legal.evtc ? ` · Registre VTC ${p.legal.evtc}` : ''}</p>` : ''}`;
}
