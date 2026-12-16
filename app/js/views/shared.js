// Vues communes : liste des conversations, conversation en temps réel, sauvegarde
import { h, mount, busy, toast, avatar, icon, tabbar, topbar, empty, fullName, shortName, download, sheet, reglageErreurs } from '../ui.js';
import { refuse, choisir } from '../lib/erreurs.js';
import { time, dateLong, sameDay, relativeDay, STATUS_LABEL } from '../lib/format.js';

/** Contacts de l'utilisateur, sous une forme commune : { key, client_id, driver_id, person, status } */
async function contactsOf(api, state) {
  if (state.profile.role === 'driver') {
    const rows = await api.listMyClients();
    return rows.filter((r) => r.client).map((r) => ({ key: `${r.client.id}/${state.profile.id}`, client_id: r.client.id, driver_id: state.profile.id, person: r.client, status: null }));
  }
  const rows = await api.listMyDrivers();
  return rows.filter((r) => r.driver).map((r) => ({ key: `${state.profile.id}/${r.driver.id}`, client_id: state.profile.id, driver_id: r.driver.id, person: r.driver.profile, status: r.driver.status }));
}

// ---------------------------------------------------------------- Conversations
export async function conversations(ctx) {
  const { api, state, root } = ctx;
  const role = state.profile.role;
  const draw = async () => {
    const [contacts, msgs] = await Promise.all([contactsOf(api, state), api.listRecentMessages()]);
    const last = {}, unread = {};
    for (const m of msgs) {
      const k = `${m.client_id}/${m.driver_id}`;
      if (!last[k]) last[k] = m; // messages triés du plus récent au plus ancien
      if (m.sender_id !== state.profile.id && !m.read_at) unread[k] = (unread[k] || 0) + 1;
    }
    const withMsg = contacts.filter((c) => last[c.key]).sort((a, b) => new Date(last[b.key].created_at) - new Date(last[a.key].created_at));
    const without = contacts.filter((c) => !last[c.key]);
    if (!ctx.isCurrent()) return;
    mount(root, h`<div class="screen"><div class="topbar"><h1>Messages</h1></div>
      ${withMsg.length ? h`<div class="list">${withMsg.map((c) => {
        const m = last[c.key], n = unread[c.key];
        return h`<a class="item" href="#/chat/${c.key}">${avatar(c.person, { status: c.status })}
          <div class="grow" style="min-width:0"><div class="row between"><b class="ellipsis">${role === 'driver' ? fullName(c.person) : shortName(c.person)}</b>
            <span class="tiny faint">${sameDay(m.created_at, new Date()) ? time(m.created_at) : relativeDay(m.created_at)}</span></div>
            <div class="row between"><span class="small ${n ? 'bold' : 'muted'} ellipsis">${m.sender_id === state.profile.id ? 'Vous : ' : ''}${m.body}</span>
            ${n ? h`<i class="badge" style="position:static">${n}</i>` : ''}</div></div></a>`;
      })}</div>` : h`<div class="card flat">${empty('💬', 'Aucune conversation', role === 'driver'
        ? 'Vos clients pourront vous écrire dès qu\'ils auront scanné votre QR code.'
        : 'Écrivez à un chauffeur depuis sa fiche.')}</div>`}
      ${without.length ? h`<div class="section-title">Démarrer une conversation</div>
        <div class="list">${without.map((c) => h`<a class="item chev" href="#/chat/${c.key}">${avatar(c.person, { status: c.status })}
          <div class="grow"><b>${role === 'driver' ? fullName(c.person) : shortName(c.person)}</b>
          ${c.status ? h`<div class="small muted">${STATUS_LABEL[c.status]}</div>` : ''}</div></a>`)}</div>` : ''}
    </div>${tabbar(role, 'messages', state.badges)}`);
  };
  await draw();
  const onMsg = () => { if (ctx.isCurrent()) draw(); };
  window.addEventListener('vtc:messages', onMsg);
  return () => window.removeEventListener('vtc:messages', onMsg);
}

// ---------------------------------------------------------------- Conversation (temps réel)
const QUICK = {
  driver: ['Je suis arrivé 🚗', 'J\'arrive dans 5 minutes', 'Je suis devant l\'entrée', 'Bien reçu, merci !'],
  client: ['J\'arrive 🙂', 'Je suis prêt(e)', 'Merci beaucoup !', 'Pouvez-vous m\'appeler ?'],
};

export async function chat(ctx) {
  const { api, state, root, params, refreshBadges } = ctx;
  const me = state.profile.id;
  const { client: clientId, driver: driverId } = params;
  if (me !== clientId && me !== driverId) throw new Error('Conversation introuvable');
  const role = state.profile.role;

  let other, status = null;
  if (role === 'driver') {
    const rows = await api.listMyClients();
    other = rows.find((r) => r.client?.id === clientId)?.client;
  } else {
    const d = await api.getDriver(driverId).catch(() => null);
    other = d?.profile; status = d?.status;
  }
  if (!other) throw new Error('Ce contact ne fait plus partie de vos contacts.');

  let messages = await api.listMessages(clientId, driverId);
  const phone = other.phone ? h`<a class="icon-btn" href="tel:${other.phone}" aria-label="Appeler">${icon('phone', 20)}</a>` : '';
  mount(root, h`<div class="screen no-tabs">
    <div class="topbar"><button class="icon-btn" data-back aria-label="Retour">${icon('back')}</button>
      ${avatar(other, { status })}<div class="grow" style="min-width:0"><b class="ellipsis">${role === 'driver' ? fullName(other) : shortName(other)}</b>
      <div class="tiny muted" id="st">${status ? STATUS_LABEL[status] : 'Client'}</div></div>${phone}</div>
    <div class="chat" id="list" aria-live="polite"></div>
    <div class="chips" id="quick" style="position:fixed;bottom:calc(76px + var(--safe-b));left:12px;right:12px;max-width:536px;margin:0 auto;flex-wrap:nowrap;overflow-x:auto">
      ${QUICK[role].map((q) => h`<button class="chip" type="button">${q}</button>`)}</div>
    <form class="composer" id="f"><textarea id="t" rows="1" maxlength="2000" placeholder="Votre message…" aria-label="Message"></textarea>
      <button type="submit" aria-label="Envoyer">${icon('send', 20)}</button></form></div>`);

  const list = root.querySelector('#list');
  const drawList = () => {
    let prev = null;
    mount(list, h`${messages.length ? '' : h`<div class="center small muted" style="margin:40px 0">Aucun message pour l'instant.<br>Écrivez le premier !</div>`}
      ${messages.map((m) => {
        const sep = !prev || !sameDay(prev.created_at, m.created_at) ? h`<div class="day-sep">${dateLong(m.created_at)}</div>` : '';
        prev = m;
        const mine = m.sender_id === me;
        if (m._failed) return h`${sep}<button class="bubble me failed" data-retry="${m.id}">${m.body}
          <time>Non envoyé · toucher pour réessayer</time></button>`;
        return h`${sep}<div class="bubble ${mine ? 'me' : 'them'}${m._pending ? ' pending' : ''}">${m.body}
          <time>${time(m.created_at)}${mine ? (m._pending ? ' · envoi…' : m.read_at ? ' · Lu' : ' · Envoyé') : ''}</time></div>`;
      })}<div style="height:44px"></div>`);
    window.scrollTo(0, document.body.scrollHeight);
  };
  drawList();
  const markRead = async () => {
    if (messages.some((m) => m.sender_id !== me && !m.read_at)) { await api.markRead(clientId, driverId).catch(() => {}); refreshBadges(); }
  };
  markRead();

  const ta = root.querySelector('#t');
  ta.addEventListener('input', () => { ta.style.height = 'auto'; ta.style.height = Math.min(120, ta.scrollHeight) + 'px'; });
  ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !('ontouchstart' in window)) { e.preventDefault(); send(); } });
  // Envoi fiable : le message reste affiché en cas d'échec, puis est renvoyé (toucher, ou retour du réseau)
  const deliver = async (tmp) => {
    tmp._failed = false; tmp._pending = true; drawList();
    try {
      const saved = await api.sendMessage({ id: tmp.id, client_id: clientId, driver_id: driverId, body: tmp.body });
      const i = messages.indexOf(tmp);
      if (i < 0) return;
      if (messages.some((m, j) => j !== i && m.id === saved.id)) messages.splice(i, 1); else messages[i] = saved;
    } catch (e) {
      tmp._pending = false; tmp._failed = true;
      if (navigator.onLine) toast(e.message, true);
    }
    drawList();
  };
  const send = async (text = ta.value) => {
    const body = text.trim();
    if (!body) return;
    const tmp = { id: crypto.randomUUID(), body, sender_id: me, created_at: new Date().toISOString(), _pending: true };
    messages.push(tmp); ta.value = ''; ta.style.height = 'auto';
    await deliver(tmp);
  };
  list.addEventListener('click', (e) => {
    const el = e.target.closest('[data-retry]'); if (!el) return;
    const m = messages.find((x) => x.id === el.dataset.retry); if (m) deliver(m);
  });
  // Retour du réseau ou de l'application : messages manqués rechargés, envois en échec relancés
  const resync = async () => {
    try {
      const fresh = await api.listMessages(clientId, driverId);
      const local = messages.filter((m) => m._pending || m._failed);
      messages = fresh.concat(local.filter((m) => !fresh.some((f) => f.id === m.id)));
      drawList(); markRead();
      messages.filter((m) => m._failed).forEach(deliver);
    } catch {}
  };
  root.querySelector('#f').onsubmit = (e) => { e.preventDefault(); send(); ta.focus(); };
  root.querySelectorAll('#quick .chip').forEach((b) => (b.onclick = () => send(b.textContent)));

  const onMsg = (e) => {
    const p = e.detail; const m = p.new;
    if (!m || m.client_id !== clientId || m.driver_id !== driverId) return;
    const i = messages.findIndex((x) => x.id === m.id);
    if (i >= 0) messages[i] = m;
    else messages.push(m);
    drawList();
    if (m.sender_id !== me && document.visibilityState === 'visible') markRead();
  };
  const onDrv = (e) => {
    const d = e.detail?.new;
    if (d && d.id === driverId && d.status) { status = d.status; const st = root.querySelector('#st'); if (st) st.textContent = STATUS_LABEL[status]; }
  };
  const onVis = () => { if (document.visibilityState === 'visible') markRead(); };
  window.addEventListener('vtc:messages', onMsg);
  window.addEventListener('vtc:drivers', onDrv);
  window.addEventListener('vtc:resync', resync);
  document.addEventListener('visibilitychange', onVis);
  return () => {
    window.removeEventListener('vtc:resync', resync);
    window.removeEventListener('vtc:messages', onMsg);
    window.removeEventListener('vtc:drivers', onDrv);
    document.removeEventListener('visibilitychange', onVis);
  };
}

// ---------------------------------------------------------------- Sauvegarde
export async function backup(ctx) {
  const { api, root, state } = ctx;
  mount(root, h`<div class="screen no-tabs">${topbar('Mes données')}
    <div class="card"><h3>Où sont mes données ?</h3>
      <p class="small muted">Tout est enregistré sur le serveur sécurisé de l'application, pas seulement sur ce téléphone :
      si vous changez de téléphone ou réinstallez l'application, reconnectez-vous et vous retrouvez tout
      (${state.profile.role === 'driver' ? 'clients, courses, factures, dépenses, messages' : 'chauffeurs, trajets, messages, factures'}).</p>
      <p class="small muted">Les mises à jour de l'application ne suppriment jamais vos données.</p></div>
    <div class="card"><h3>Télécharger une copie</h3>
      <p class="small muted">Fichier contenant l'ensemble de vos données (format JSON, lisible par tout informaticien).
      Conservez-le dans votre Google Drive, iCloud ou envoyez-le-vous par e-mail.</p>
      <button class="btn" id="dl">${icon('download', 18)} Télécharger mes données</button>
      <p class="hint" id="last"></p></div>
    ${state.profile.role === 'driver' ? h`<div class="card flat small muted">Pour vos factures au format Excel ou PDF, utilisez le menu <a class="link" href="#/chauffeur/factures">Factures</a>.</div>` : ''}
    <div class="card"><h3>Rapports d'erreur</h3>
      <p class="small muted">Si l'application plante, un rapport technique sans donnée personnelle nous aide à corriger le défaut. <a class="link" href="#/confidentialite">En savoir plus</a></p>
      ${reglageErreurs()}</div>
    <div class="card" style="border:1px solid var(--red-soft)"><h3 style="color:var(--red)">Supprimer mon compte</h3>
      <p class="small muted">Efface définitivement votre compte, vos messages, contacts, photos et documents.
      Les factures déjà émises sont conservées 10 ans, comme l'exige la loi.</p>
      <button class="btn danger" id="del">Supprimer mon compte</button></div>
  </div>`);
  root.querySelector('#del').onclick = (e) => busy(e.target, async () => {
    const p = await api.accountDeletionPreview();
    if (p.is_owner) return toast('L\'administrateur principal ne peut pas supprimer son compte.', true);
    if (p.in_progress) return toast('Une course est en cours : terminez-la d\'abord.', true);
    const s = sheet(h`<h2>Supprimer définitivement ?</h2>
      <ul class="steps">
        ${p.upcoming ? h`<li><b>${p.upcoming} course(s) à venir</b> seront annulées et l'autre personne prévenue.</li>` : ''}
        <li>Une copie de vos données va d'abord être téléchargée sur ce téléphone.</li>
        ${p.invoices_kept ? h`<li>${p.invoices_kept} facture(s) émise(s) restent archivées 10 ans (obligation légale).</li>` : ''}
        <li>Cette action est <b>irréversible</b>.</li></ul>
      <label class="field"><span>Pour confirmer, tapez SUPPRIMER</span><input class="input" id="confirm" autocomplete="off" autocapitalize="characters"></label>
      <div class="btn-row" style="margin-top:14px"><button class="btn ghost" data-close>Annuler</button><button class="btn danger" id="go">Supprimer</button></div>`);
    s.el.querySelector('#go').onclick = (ev) => busy(ev.target, async () => {
      const word = s.el.querySelector('#confirm').value.trim().toUpperCase();
      if (word !== 'SUPPRIMER') return toast('Tapez SUPPRIMER pour confirmer', true);
      const data = await api.exportAll();
      download(`mes-donnees-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(data, null, 2), 'application/json');
      await api.deleteMyAccount(word);
      s.close(); const refus = refuse(); localStorage.clear(); if (refus) choisir(false); // le refus du suivi survit au compte
      toast('Votre compte a été supprimé');
      setTimeout(() => { location.hash = '/'; location.reload(); }, 1500);
    });
  });
  const last = localStorage.getItem('lastBackup');
  if (last) root.querySelector('#last').textContent = `Dernière copie téléchargée : ${new Date(last).toLocaleString('fr-FR')}`;
  root.querySelector('#dl').onclick = (e) => busy(e.target, async () => {
    const data = await api.exportAll();
    const stamp = new Date().toISOString().slice(0, 10);
    download(`sauvegarde-${state.profile.first_name || 'compte'}-${stamp}.json`.toLowerCase(), JSON.stringify(data, null, 2), 'application/json');
    localStorage.setItem('lastBackup', new Date().toISOString());
    toast('Sauvegarde téléchargée');
    root.querySelector('#last').textContent = `Dernière copie téléchargée : ${new Date().toLocaleString('fr-FR')}`;
  });
}
