// Sécurité réciproque (toujours gratuite) : SOS, contacts de confiance, signalements, blocage.
// La position n'est lue qu'au moment d'un SOS, si la personne laisse la case cochée.
import { h, mount, busy, toast, icon, topbar, sheet, confirmSheet, empty, fullName } from '../ui.js';
import { dateTime, dateShort } from '../lib/format.js';

export const REPORT_CATS = { comportement: 'Comportement inapproprié', conduite: 'Conduite dangereuse', harcelement: 'Harcèlement',
  securite: 'Je ne me suis pas senti(e) en sécurité', fraude: 'Fraude ou paiement', vehicule: 'Véhicule non conforme', autre: 'Autre' };
const REPORT_STATUS = { open: ['Reçu', 'pending'], investigating: ['En cours d\'examen', 'accepted'], closed: ['Traité', 'completed'] };

const getPosition = () => new Promise((resolve) => {
  if (!('geolocation' in navigator)) return resolve(null);
  navigator.geolocation.getCurrentPosition((p) => resolve(p.coords), () => resolve(null), { enableHighAccuracy: true, timeout: 8000, maximumAge: 30000 });
});

// Bouton SOS : appel des secours en premier, puis alerte à l'équipe et aux contacts de confiance
export function sosSheet(api, booking = null, describe = '') {
  const s = sheet(h`<h2 style="color:var(--red)">🚨 Urgence</h2>
    <p class="small muted">En cas de danger immédiat, appelez d'abord les secours.</p>
    <div class="btn-row"><a class="btn danger" href="tel:112">${icon('phone', 18)} 112</a><a class="btn danger" href="tel:17">${icon('phone', 18)} Police 17</a></div>
    <div class="btn-row" style="margin-top:8px"><a class="btn ghost small" href="tel:15">SAMU 15</a><a class="btn ghost small" href="sms:114">SMS 114 (sourds, malentendants)</a></div>
    <label class="row" style="gap:10px;margin:16px 0 8px"><input type="checkbox" id="loc" checked style="width:22px;height:22px">
      <span class="small">Joindre ma position à l'alerte (uniquement maintenant, effacée après 30 jours)</span></label>
    <button class="btn" id="alert" style="background:var(--red)">Alerter l'équipe et mes contacts de confiance</button>
    <div id="after"></div>`);
  s.el.querySelector('#alert').onclick = (e) => busy(e.target, async () => {
    const coords = s.el.querySelector('#loc').checked ? await getPosition() : null;
    await api.triggerSos(booking?.id || null, coords?.latitude ?? null, coords?.longitude ?? null, coords ? Math.round(coords.accuracy) : null);
    const trusted = await api.listTrustedContacts().catch(() => []);
    const where = coords ? ` Ma position : https://www.openstreetmap.org/?mlat=${coords.latitude.toFixed(5)}&mlon=${coords.longitude.toFixed(5)}#map=17/${coords.latitude.toFixed(5)}/${coords.longitude.toFixed(5)}` : '';
    const text = `🚨 Alerte de sécurité envoyée depuis Mon Chauffeur.${describe ? ' ' + describe + '.' : ''}${where} Appelle-moi.`;
    e.target.remove();
    mount(s.el.querySelector('#after'), h`<div class="banner info" style="margin-top:10px"><b>L'équipe Mon Chauffeur est prévenue.</b>${coords ? '' : h`<div class="small">Position non jointe.</div>`}</div>
      ${trusted.length ? h`<div class="section-title">Prévenir mes contacts de confiance</div>
        <div class="list">${trusted.map((t) => h`<a class="item chev" href="sms:${t.phone.replace(/[^0-9+]/g, '')}?body=${encodeURIComponent(text)}">💬<div class="grow"><b>${t.name}</b><div class="small muted">Envoyer un SMS · ${t.phone}</div></div></a>`)}</div>`
        : h`<p class="hint">Ajoutez jusqu'à 3 contacts de confiance dans Sécurité pour les prévenir en un geste.</p>`}`);
  });
  return s;
}

export function reportSheet(api, otherId, otherName, bookingId = null) {
  const s = sheet(h`<h2>Signaler ${otherName}</h2>
    <p class="small muted">Votre signalement est confidentiel : la personne signalée ne le voit pas. L'équipe l'examine rapidement.</p>
    <label class="field"><span>Motif</span><select class="input" id="cat">${Object.entries(REPORT_CATS).map(([k, v]) => h`<option value="${k}">${v}</option>`)}</select></label>
    <label class="field"><span>Que s'est-il passé ? (10 caractères minimum)</span><textarea class="input" id="desc" rows="4" maxlength="2000"></textarea></label>
    <button class="btn" id="send">Envoyer le signalement</button>`);
  s.el.querySelector('#send').onclick = (e) => busy(e.target, async () => {
    const desc = s.el.querySelector('#desc').value.trim();
    if (desc.length < 10) throw new Error('Décrivez la situation en quelques mots (10 caractères minimum)');
    await api.createReport(otherId, s.el.querySelector('#cat').value, desc, bookingId);
    s.close(); toast('Signalement envoyé — merci');
  });
}

// Blocage : plus aucune réservation ni message entre les deux comptes (réversible par celui qui bloque)
export async function toggleBlock(api, clientId, driverId, as, blocked, name, done) {
  if (!blocked && !(await confirmSheet(`Bloquer ${name} ?`, 'Vous ne pourrez plus échanger ni réserver ensemble. Vous pourrez débloquer plus tard.', { ok: 'Bloquer', danger: true }))) return;
  await busy(null, async () => { await api.setBlocked(clientId, driverId, as, !blocked); toast(blocked ? 'Débloqué' : 'Bloqué'); done && done(); });
}

// Écran « Sécurité » (chauffeur et client)
export async function safetyHome(ctx) {
  const { api, root } = ctx;
  const draw = async () => {
    const [trusted, reports] = await Promise.all([api.listTrustedContacts(), api.listMyReports()]);
    if (!ctx.isCurrent()) return;
    mount(root, h`<div class="screen no-tabs">${topbar('Sécurité')}
      <button class="btn" id="sos" style="background:var(--red)">🚨 SOS — j'ai besoin d'aide</button>
      <p class="hint">Gratuit, toujours. Pendant une course, le bouton SOS est aussi sur l'écran de la course.</p>
      <div class="section-title">Mes contacts de confiance (${trusted.length}/3)</div>
      ${trusted.length ? h`<div class="list">${trusted.map((t) => h`<div class="item"><span class="avatar tone-3" style="width:38px;height:38px">👤</span>
        <div class="grow"><b>${t.name}</b><div class="small muted">${t.phone}</div></div>
        <button class="icon-btn" data-del="${t.id}" aria-label="Retirer ${t.name}">${icon('trash', 18)}</button></div>`)}</div>`
        : h`<div class="card flat small muted">Ajoutez des proches à prévenir par SMS en un geste en cas de problème.</div>`}
      ${trusted.length < 3 ? h`<form class="card" id="add"><label class="field"><span>Prénom</span><input class="input" name="name" required maxlength="80"></label>
        <label class="field"><span>Téléphone</span><input class="input" name="phone" type="tel" required pattern="[0-9 +.]{6,20}"></label>
        <button class="btn ghost" type="submit">Ajouter ce contact</button></form>` : ''}
      <div class="section-title">Mes signalements</div>
      ${reports.length ? h`<div class="list">${reports.map((r) => h`<div class="item"><div class="grow"><b>${REPORT_CATS[r.category]}</b>
        <div class="small muted">${dateShort(r.created_at)}</div></div><span class="pill ${REPORT_STATUS[r.status][1]}">${REPORT_STATUS[r.status][0]}</span></div>`)}</div>`
        : h`<div class="card flat small muted">Aucun signalement. Pour signaler quelqu'un, ouvrez sa fiche ou la course concernée.</div>`}
      <div class="card flat small muted" style="margin-top:14px"><b>Vos données de sécurité</b><br>
        Votre position n'est jamais suivie. Elle n'est lue qu'au moment où vous déclenchez un SOS, si vous laissez la case cochée,
        n'est visible que par l'équipe chargée de la sécurité (chaque consultation est enregistrée) et est effacée au bout de 30 jours.</div>
    </div>`);
    root.querySelector('#sos').onclick = () => sosSheet(api);
    root.querySelectorAll('[data-del]').forEach((b) => (b.onclick = async () => {
      if (await confirmSheet('Retirer ce contact ?', '', { ok: 'Retirer' })) busy(null, async () => { await api.deleteTrustedContact(b.dataset.del); draw(); });
    }));
    const f = root.querySelector('#add');
    if (f) f.onsubmit = (e) => { e.preventDefault(); busy(f.querySelector('button'), async () => {
      await api.addTrustedContact(f.name.value.trim(), f.phone.value.trim()); toast('Contact ajouté'); draw();
    }); };
  };
  await draw();
}
