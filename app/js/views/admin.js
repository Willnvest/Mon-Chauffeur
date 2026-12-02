// Espace administrateur : visible uniquement des comptes inscrits dans la table « admins ».
// Chaque écran vérifie la permission nécessaire ; la base de données la vérifie aussi (RLS + fonctions).
import { h, raw, mount, busy, toast, icon, topbar, sheet, formData, confirmSheet, empty, fullName, avatar } from '../ui.js';
import { dateShort, dateTime, eur } from '../lib/format.js';

export const PERMS = {
  accounts: 'Comptes (chauffeurs, clients, suspension)',
  documents: 'Documents professionnels',
  incidents: 'Signalements et incidents',
  services: 'Activation des services',
  pricing: 'Tarifs, promotions, gratuités',
  admins: 'Administrateurs secondaires',
  stats: 'Statistiques',
  settings: 'Paramètres de la plateforme',
  audit: 'Journal des actions',
};
const DOC_KIND = {
  carte_vtc: 'Carte professionnelle VTC', permis: 'Permis de conduire', registre_vtc: 'Inscription au registre VTC',
  assurance: 'Assurance (RC circulation et transport)', carte_grise: 'Carte grise du véhicule', kbis_siret: 'Kbis ou avis de situation SIRET',
  piece_identite: 'Pièce d\'identité', autre: 'Autre document',
};
export { DOC_KIND };
const DOC_STATUS = { pending: ['À vérifier', 'pending'], approved: ['Validé', 'completed'], rejected: ['Refusé', 'cancelled'] };
const can = (state, p) => !!state.admin && (state.admin.is_owner || state.admin.permissions?.includes(p));
const euros = (cents) => (cents == null ? '—' : eur(cents / 100));
const denied = (root) => mount(root, h`<div class="screen no-tabs">${topbar('Accès refusé')}<div class="card flat">${empty('🔒', 'Permission manquante', 'Demandez à l\'administrateur principal de vous accorder cet accès.')}</div></div>`);

// ---------------------------------------------------------------- Accueil de l'administration
export async function home(ctx) {
  const { api, root, state } = ctx;
  const stats = can(state, 'stats') ? await api.adminStats().catch(() => null) : null;
  const tile = (perm, href, ic, label, sub) => (can(state, perm) ? h`<a class="item chev" href="${href}"><span class="avatar tone-1" style="width:38px;height:38px">${ic}</span>
    <div class="grow"><b>${label}</b><div class="small muted">${sub}</div></div></a>` : '');
  mount(root, h`<div class="screen no-tabs">${topbar('Administration')}
    <div class="card dark"><div class="small" style="color:#aab3c5">${state.admin.is_owner ? 'Administrateur principal' : 'Administrateur'}</div>
      <b style="font-size:20px">${fullName(state.profile)}</b></div>
    ${stats ? h`<div class="section-title">Statistiques</div>
      <div class="stats"><div class="stat"><b>${stats.chauffeurs}</b><span>Chauffeurs</span></div>
        <div class="stat"><b>${stats.clients}</b><span>Clients</span></div>
        <div class="stat"><b>${stats.chauffeurs_en_ligne}</b><span>En ligne</span></div></div>
      <div class="stats" style="margin-top:8px"><div class="stat"><b>${stats.reservations_30j}</b><span>Réservations 30 j</span></div>
        <div class="stat"><b>${stats.courses_terminees_30j}</b><span>Courses 30 j</span></div>
        <div class="stat"><b>${stats.documents_a_verifier}</b><span>Documents à vérifier</span></div></div>
      <p class="hint">${stats.nouveaux_7j} nouveaux comptes en 7 jours · ${stats.comptes_suspendus} suspendus · ${stats.liens_client_chauffeur} liens client-chauffeur</p>` : ''}
    <div class="section-title">Gestion</div>
    <div class="list">
      ${tile('accounts', '#/admin/comptes', '👥', 'Comptes', 'Chauffeurs et clients, suspension')}
      ${tile('incidents', '#/admin/incidents', '🚨', 'Sécurité et incidents', 'Alertes SOS, signalements')}
      ${tile('documents', '#/admin/documents', '📄', 'Documents', stats ? `${stats.documents_a_verifier} à vérifier` : 'Validation des pièces')}
      ${tile('services', '#/admin/services', '🧩', 'Services', 'Activer ou désactiver')}
      ${tile('pricing', '#/admin/tarifs', '💶', 'Tarifs et promotions', 'Prix, facturation, gratuités, essais')}
      ${tile('admins', '#/admin/admins', '🛡️', 'Administrateurs', 'Accès et permissions')}
      ${tile('settings', '#/admin/parametres', '⚙️', 'Paramètres', 'Réglages de la plateforme')}
      ${tile('audit', '#/admin/journal', '🧾', 'Journal des actions', 'Historique inaltérable')}
    </div>
  </div>`);
}

// ---------------------------------------------------------------- Comptes
export async function accounts(ctx) {
  const { api, root, state, query } = ctx;
  if (!can(state, 'accounts')) return denied(root);
  let filter = { search: query.q || '', role: query.role || '', suspended: false };
  const draw = async () => {
    const rows = await api.adminListProfiles(filter);
    if (!ctx.isCurrent()) return;
    mount(root, h`<div class="screen no-tabs">${topbar('Comptes')}
      <form id="sf" class="row" style="gap:8px"><input class="input grow" name="q" placeholder="Nom, e-mail, téléphone" value="${filter.search}">
        <button class="btn small shrink" type="submit">${icon('search', 18)}</button></form>
      <div class="chips" style="margin:12px 0">${[['', 'Tous'], ['driver', 'Chauffeurs'], ['client', 'Clients'], ['suspended', 'Suspendus']].map(([k, l]) =>
        h`<button class="chip ${(k === 'suspended' ? filter.suspended : !filter.suspended && filter.role === k) ? 'on' : ''}" data-f="${k}">${l}</button>`)}</div>
      ${rows.length ? h`<div class="list">${rows.map((p) => h`<a class="item chev" href="#/admin/compte/${p.id}">${avatar(p)}
        <div class="grow" style="min-width:0"><div class="row between"><b class="ellipsis">${fullName(p)}</b>
          <span class="pill ${p.suspended_at ? 'cancelled' : p.role === 'driver' ? 'accepted' : 'pending'}">${p.suspended_at ? 'Suspendu' : p.role === 'driver' ? 'Chauffeur' : 'Client'}</span></div>
          <div class="small muted ellipsis">${p.email || ''}${p.phone ? ' · ' + p.phone : ''}</div>
          <div class="tiny faint">Inscrit le ${dateShort(p.created_at)}</div></div></a>`)}</div>`
        : h`<div class="card flat">${empty('👥', 'Aucun compte trouvé')}</div>`}
      <p class="hint">${rows.length} résultat(s) affiché(s), 100 au maximum.</p></div>`);
    root.querySelector('#sf').onsubmit = (e) => { e.preventDefault(); filter.search = e.target.q.value; draw(); };
    root.querySelectorAll('[data-f]').forEach((b) => (b.onclick = () => {
      if (b.dataset.f === 'suspended') filter = { ...filter, role: '', suspended: true };
      else filter = { ...filter, role: b.dataset.f, suspended: false };
      draw();
    }));
  };
  await draw();
}

export async function account(ctx) {
  const { api, root, state, params } = ctx;
  if (!can(state, 'accounts')) return denied(root);
  const draw = async () => {
    const a = await api.adminGetAccount(params.id);
    const services = can(state, 'pricing') ? await api.listServices() : [];
    if (!ctx.isCurrent()) return;
    const p = a.profile, l = a.legal || {};
    const now = Date.now();
    const activeEnt = a.entitlements.filter((e) => !e.revoked_at && new Date(e.starts_at) <= now && (!e.ends_at || new Date(e.ends_at) > now));
    mount(root, h`<div class="screen no-tabs">${topbar(fullName(p))}
      <div class="card"><div class="row" style="gap:12px">${avatar(p, { size: 'lg' })}<div class="grow">
        <b>${fullName(p)}</b><div class="small muted">${p.role === 'driver' ? 'Chauffeur' : 'Client'} · inscrit le ${dateShort(p.created_at)}</div></div></div>
        <dl class="kv" style="margin-top:12px"><dt>E-mail</dt><dd>${p.email || '—'}</dd><dt>Téléphone</dt><dd>${p.phone || '—'}</dd>
          <dt>Réservations</dt><dd>${a.bookings}</dd>
          ${a.driver ? h`<dt>Code QR</dt><dd>${a.driver.public_code}</dd><dt>Statut</dt><dd>${a.driver.status}</dd>` : ''}</dl></div>
      ${p.suspended_at ? h`<div class="banner danger">Compte suspendu le ${dateShort(p.suspended_at)} : ${p.suspended_reason || ''}</div>` : ''}
      <button class="btn ${p.suspended_at ? '' : 'danger'}" id="susp" style="margin-top:10px">${p.suspended_at ? 'Réactiver le compte' : 'Suspendre le compte'}</button>
      ${a.driver ? h`<div class="section-title">Informations légales déclarées</div>
        <div class="card"><dl class="kv"><dt>Raison sociale</dt><dd>${l.legal_name || '—'}</dd><dt>SIRET</dt><dd>${l.siret || '—'}</dd>
          <dt>Carte VTC</dt><dd>${l.vtc_card_number || '—'}</dd><dt>Registre VTC</dt><dd>${l.evtc_number || '—'}</dd>
          <dt>Adresse</dt><dd>${[l.address_line, l.postal_code, l.city].filter(Boolean).join(' ') || '—'}</dd></dl>
          <p class="hint">Déclaratif : à comparer avec les documents ci-dessous.</p></div>
        <div class="section-title">Documents</div>
        ${a.documents.length ? h`<div class="list">${a.documents.map((d) => docRow(d))}</div>` : h`<div class="card flat small muted">Aucun document envoyé.</div>`}` : ''}
      ${can(state, 'pricing') ? h`<div class="section-title">Formules et gratuités</div>
        <div class="card">${activeEnt.length ? activeEnt.map((e) => h`<div class="row between small" style="padding:4px 0">
            <span><b>${e.plan_key.toUpperCase()}</b> · ${e.source === 'gift' ? 'offert' : e.source === 'trial' ? 'essai' : e.source}${e.ends_at ? ' jusqu\'au ' + dateShort(e.ends_at) : ' sans limite'}</span>
            <button class="link" data-rev="${e.id}">Retirer</button></div>`) : h`<span class="small muted">Aucune formule active.</span>`}
          <button class="btn ghost small" id="grant" style="margin-top:10px">${icon('plus', 16)} Offrir une formule ou un essai</button></div>
        <div class="section-title">Facturation propre à ce compte</div>
        <div class="card">${services.filter((s) => !s.is_safety).map((s) => {
          const o = a.overrides.find((x) => x.service_key === s.key);
          const val = o ? (o.billing_enabled ? 'on' : 'off') : 'default';
          return h`<div class="row between small" style="padding:4px 0;gap:8px"><span class="grow">${s.name}</span>
            <select class="input" style="max-width:170px;padding:6px" data-ov="${s.key}">
              <option value="default" ${val === 'default' ? raw('selected') : ''}>Règle générale (${s.billing_enabled ? 'payant' : 'gratuit'})</option>
              <option value="off" ${val === 'off' ? raw('selected') : ''}>Gratuit pour ce compte</option>
              <option value="on" ${val === 'on' ? raw('selected') : ''}>Payant pour ce compte</option></select></div>`;
        })}<p class="hint">Ne change que la facturation : la disponibilité du service reste celle de l'onglet Services.</p></div>` : ''}
    </div>`);
    root.querySelector('#susp').onclick = () => {
      if (p.suspended_at) {
        return confirmSheet('Réactiver ce compte ?', 'La personne retrouve immédiatement l\'accès à l\'application.', { ok: 'Réactiver' })
          .then((ok) => ok && busy(null, async () => { await api.adminSetSuspended(p.id, false); toast('Compte réactivé'); draw(); }));
      }
      const s = sheet(h`<h2>Suspendre ${fullName(p)}</h2><form id="f"><label class="field"><span>Motif (visible par la personne)</span>
        <textarea class="input" name="reason" rows="3" maxlength="500" required></textarea></label>
        <p class="hint">Le compte ne peut plus rien faire tant qu'il est suspendu. Ses données sont conservées.</p>
        <button class="btn danger" type="submit">Suspendre</button></form>`);
      s.el.querySelector('#f').onsubmit = (e) => { e.preventDefault();
        busy(e.target.querySelector('button'), async () => { await api.adminSetSuspended(p.id, true, e.target.reason.value); s.close(); toast('Compte suspendu'); draw(); }); };
    };
    bindDocActions(root, api, draw);
    root.querySelectorAll('[data-rev]').forEach((b) => (b.onclick = async () => {
      if (await confirmSheet('Retirer cette formule ?', '', { ok: 'Retirer', danger: true })) busy(b, async () => { await api.adminRevokeEntitlement(b.dataset.rev); toast('Formule retirée'); draw(); });
    }));
    root.querySelector('#grant')?.addEventListener('click', () => grantSheet(api, [p.id], draw));
    root.querySelectorAll('[data-ov]').forEach((sel) => (sel.onchange = () => busy(null, async () => {
      await api.setBillingOverride(p.id, sel.dataset.ov, sel.value === 'default' ? null : sel.value === 'on');
      toast('Facturation mise à jour');
    })));
  };
  await draw();
}

function grantSheet(api, userIds, done) {
  const s = sheet(h`<h2>Offrir une formule</h2><form id="g">
    <label class="field"><span>Formule</span><select class="input" name="plan"><option value="premium">PREMIUM</option><option value="pro">PRO</option></select></label>
    <div class="row"><label class="field grow"><span>Durée (jours)</span><input class="input" name="days" type="number" min="1" value="60"></label>
      <label class="field grow"><span>Type</span><select class="input" name="source"><option value="gift">Gratuité</option><option value="trial">Essai</option></select></label></div>
    <label class="field"><span>Note interne</span><input class="input" name="note" maxlength="300" placeholder="Ex. : partenaires de lancement"></label>
    <p class="hint">Laissez la durée vide pour une gratuité sans limite. Les tarifs des autres utilisateurs ne changent pas.</p>
    <button class="btn" type="submit">Offrir à ${userIds.length} compte(s)</button></form>`);
  s.el.querySelector('#g').onsubmit = (e) => { e.preventDefault(); const v = formData(e.target);
    busy(e.target.querySelector('button'), async () => {
      const n = await api.adminGrant(userIds, v.plan, v.days ? Number(v.days) : null, v.source, v.note);
      s.close(); toast(`Formule offerte à ${n} compte(s)`); done?.();
    }); };
}

function docRow(d, withOwner = false) {
  const [label, tone] = DOC_STATUS[d.status];
  const expired = d.expires_on && new Date(d.expires_on) < new Date();
  return h`<div class="item" style="align-items:flex-start"><div class="grow" style="min-width:0">
    <div class="row between"><b class="small">${DOC_KIND[d.kind] || d.kind}</b><span class="pill ${tone}">${label}</span></div>
    ${withOwner && d.driver?.profile ? h`<div class="small"><a class="link" href="#/admin/compte/${d.driver_id}">${fullName(d.driver.profile)}</a></div>` : ''}
    <div class="tiny muted">Envoyé le ${dateShort(d.created_at)}${d.expires_on ? ` · expire le ${dateShort(d.expires_on)}` : ''}${expired ? ' · EXPIRÉ' : ''}</div>
    ${d.reject_reason ? h`<div class="tiny" style="color:var(--red)">Motif du refus : ${d.reject_reason}</div>` : ''}
    <div class="row" style="gap:8px;margin-top:8px"><button class="btn small ghost shrink" data-view="${d.file_path}">Voir le fichier</button>
      ${d.status === 'pending' ? h`<button class="btn small shrink" data-ok="${d.id}">Valider</button><button class="btn small danger shrink" data-ko="${d.id}">Refuser</button>` : ''}</div>
  </div></div>`;
}

function bindDocActions(root, api, done) {
  root.querySelectorAll('[data-view]').forEach((b) => (b.onclick = () => busy(b, async () => {
    const url = await api.documentUrl(b.dataset.view);
    window.open(url, '_blank', 'noopener');
  })));
  root.querySelectorAll('[data-ok]').forEach((b) => (b.onclick = () => busy(b, async () => {
    await api.adminReviewDocument(b.dataset.ok, true); toast('Document validé'); done();
  })));
  root.querySelectorAll('[data-ko]').forEach((b) => (b.onclick = () => {
    const s = sheet(h`<h2>Refuser le document</h2><form id="r"><label class="field"><span>Motif (visible par le chauffeur)</span>
      <textarea class="input" name="reason" rows="3" maxlength="500" required placeholder="Ex. : document illisible, date d'expiration dépassée"></textarea></label>
      <button class="btn danger" type="submit">Refuser</button></form>`);
    s.el.querySelector('#r').onsubmit = (e) => { e.preventDefault();
      busy(e.target.querySelector('button'), async () => { await api.adminReviewDocument(b.dataset.ko, false, e.target.reason.value); s.close(); toast('Document refusé'); done(); }); };
  }));
}

// ---------------------------------------------------------------- Documents à vérifier
export async function documents(ctx) {
  const { api, root, state } = ctx;
  if (!can(state, 'documents')) return denied(root);
  let status = 'pending';
  const draw = async () => {
    const docs = await api.adminListDocuments(status);
    if (!ctx.isCurrent()) return;
    mount(root, h`<div class="screen no-tabs">${topbar('Documents')}
      <div class="seg">${[['pending', 'À vérifier'], ['approved', 'Validés'], ['rejected', 'Refusés']].map(([k, l]) => h`<button data-s="${k}" class="${status === k ? 'on' : ''}">${l}</button>`)}</div>
      <div style="margin-top:12px">${docs.length ? h`<div class="list">${docs.map((d) => docRow(d, true))}</div>`
        : h`<div class="card flat">${empty('📄', status === 'pending' ? 'Aucun document en attente' : 'Aucun document')}</div>`}</div></div>`);
    root.querySelectorAll('[data-s]').forEach((b) => (b.onclick = () => { status = b.dataset.s; draw(); }));
    bindDocActions(root, api, draw);
  };
  await draw();
}

// ---------------------------------------------------------------- Services (disponibilité)
export async function services(ctx) {
  const { api, root, state } = ctx;
  if (!can(state, 'services') && !can(state, 'pricing')) return denied(root);
  const draw = async () => {
    const list = await api.listServices();
    if (!ctx.isCurrent()) return;
    mount(root, h`<div class="screen no-tabs">${topbar('Services')}
      <p class="hint" style="margin-bottom:10px">Un service désactivé disparaît pour tous les utilisateurs. Sa facturation se règle séparément dans « Tarifs et promotions ».</p>
      <div class="list">${list.map((s) => h`<label class="item" style="gap:12px"><div class="grow"><b>${s.name}</b>
          <div class="small muted">${s.description || ''}${s.is_safety ? ' · toujours gratuit' : ''}</div></div>
        <input type="checkbox" class="switch" data-en="${s.key}" ${s.enabled ? raw('checked') : ''} ${can(state, 'services') ? '' : raw('disabled')} aria-label="Activer ${s.name}"></label>`)}</div></div>`);
    root.querySelectorAll('[data-en]').forEach((c) => (c.onchange = () => busy(null, async () => {
      try { await api.updateService(c.dataset.en, { enabled: c.checked }); toast(c.checked ? 'Service activé' : 'Service désactivé'); }
      catch (e) { c.checked = !c.checked; throw e; }
    })));
  };
  await draw();
}

// ---------------------------------------------------------------- Tarifs et promotions (réservé à la permission « pricing »)
export async function pricing(ctx) {
  const { api, root, state } = ctx;
  if (!can(state, 'pricing')) return denied(root);
  let tab = 'prix';
  const draw = async () => {
    const [plans, svc, ps, promos, ents] = await Promise.all([api.listPlans(), api.listServices(), api.listPlanServices(), api.listPromotions(), api.adminListEntitlements()]);
    if (!ctx.isCurrent()) return;
    const inPlan = (p, s) => ps.some((x) => x.plan_key === p && x.service_key === s);
    const now = Date.now();
    let body = '';
    if (tab === 'prix') {
      body = h`${plans.map((p) => h`<form class="card" data-plan="${p.key}"><div class="row between"><b>${p.name}</b>
          <label class="row small" style="gap:6px">Facturée <input type="checkbox" class="switch" name="billing_enabled" ${p.billing_enabled ? raw('checked') : ''}></label></div>
        ${p.kind === 'one_time' ? h`<label class="field" style="margin-top:10px"><span>Prix unique (€)</span><input class="input" name="price_once" type="number" step="0.01" min="0" value="${p.price_once_cents / 100}"></label>`
          : h`<div class="row" style="margin-top:10px"><label class="field grow"><span>Par mois (€)</span><input class="input" name="price_month" type="number" step="0.01" min="0" value="${p.price_month_cents / 100}"></label>
            <label class="field grow"><span>Par an (€)</span><input class="input" name="price_year" type="number" step="0.01" min="0" value="${p.price_year_cents / 100}"></label></div>`}
        <label class="row small" style="gap:6px;margin-bottom:10px"><input type="checkbox" name="active" ${p.active ? raw('checked') : ''}> Formule proposée</label>
        <button class="btn small" type="submit">Enregistrer ${p.name}</button></form>`)}
        <p class="hint">« Facturée » activé : la formule est proposée à l'achat dans « Mon abonnement » (paiement par Stripe). Désactivé : elle n'est plus proposée.</p>`;
    } else if (tab === 'facturation') {
      body = h`<p class="hint" style="margin-bottom:10px">Payant = réservé aux formules qui l'incluent. Gratuit = accessible à tous. La disponibilité se règle dans « Services ».</p>
        <div class="list">${svc.map((s) => h`<div class="item" style="flex-direction:column;align-items:stretch;gap:6px">
          <div class="row between"><b>${s.name}</b>${s.is_safety ? h`<span class="pill completed">Toujours gratuit</span>`
            : h`<label class="row small" style="gap:6px">Payant <input type="checkbox" class="switch" data-bill="${s.key}" ${s.billing_enabled ? raw('checked') : ''}></label>`}</div>
          ${s.is_safety ? '' : h`<div class="row small" style="gap:14px">${plans.filter((p) => p.kind === 'subscription').map((p) => h`<label class="row" style="gap:4px">
            <input type="checkbox" data-ps="${p.key}|${s.key}" ${inPlan(p.key, s.key) ? raw('checked') : ''}> inclus dans ${p.name}</label>`)}</div>`}
          ${s.enabled ? '' : h`<span class="tiny" style="color:var(--red)">Service actuellement désactivé</span>`}</div>`)}</div>`;
    } else if (tab === 'promos') {
      body = h`<button class="btn" id="newPromo">${icon('plus', 18)} Nouvelle promotion</button>
        ${promos.length ? h`<div class="list" style="margin-top:12px">${promos.map((p) => {
          const live = p.active && new Date(p.starts_at) <= now && (!p.ends_at || new Date(p.ends_at) > now);
          return h`<button class="item" data-promo="${p.id}" style="text-align:left"><div class="grow"><div class="row between"><b>${p.name}</b>
            <span class="pill ${live ? 'completed' : 'cancelled'}">${live ? 'En cours' : 'Inactive'}</span></div>
            <div class="small muted">${p.code ? 'Code ' + p.code + ' · ' : ''}${p.kind === 'percent' ? `-${p.value} %` : p.kind === 'amount' ? `-${euros(p.value)}` : `${p.value} jours offerts`}${p.plan_key ? ' sur ' + p.plan_key.toUpperCase() : ''}</div>
            <div class="tiny faint">Du ${dateShort(p.starts_at)}${p.ends_at ? ' au ' + dateShort(p.ends_at) : ', sans fin'}${p.max_uses ? ` · ${p.uses}/${p.max_uses} utilisations` : ''}</div></div></button>`;
        })}</div>` : h`<div class="card flat" style="margin-top:12px">${empty('🏷️', 'Aucune promotion')}</div>`}`;
    } else {
      const active = ents.filter((e) => !e.revoked_at && (!e.ends_at || new Date(e.ends_at) > now));
      body = h`<button class="btn" id="bulk">${icon('plus', 18)} Offrir une formule à plusieurs chauffeurs</button>
        <p class="hint">Pour un seul compte : ouvrez sa fiche dans « Comptes ».</p>
        ${active.length ? h`<div class="list" style="margin-top:12px">${active.map((e) => h`<div class="item"><div class="grow">
          <b>${fullName(e.profile)}</b><div class="small muted">${e.plan_key.toUpperCase()} · ${e.source === 'gift' ? 'gratuité' : e.source === 'trial' ? 'essai' : e.source}${e.ends_at ? ' · jusqu\'au ' + dateShort(e.ends_at) : ' · sans limite'}</div>
          ${e.note ? h`<div class="tiny faint">${e.note}</div>` : ''}</div><button class="link" data-rev="${e.id}">Retirer</button></div>`)}</div>`
          : h`<div class="card flat" style="margin-top:12px">${empty('🎁', 'Aucune gratuité ni essai en cours')}</div>`}`;
    }
    mount(root, h`<div class="screen no-tabs">${topbar('Tarifs et promotions', { right: h`<a class="icon-btn" href="#/admin/journal?type=plans" aria-label="Historique">🧾</a>` })}
      <div class="seg">${[['prix', 'Prix'], ['facturation', 'Facturation'], ['promos', 'Promos'], ['gratuites', 'Gratuités']].map(([k, l]) => h`<button data-t="${k}" class="${tab === k ? 'on' : ''}">${l}</button>`)}</div>
      <div style="margin-top:12px">${body}</div></div>`);

    root.querySelectorAll('[data-t]').forEach((b) => (b.onclick = () => { tab = b.dataset.t; draw(); }));
    root.querySelectorAll('[data-plan]').forEach((f) => (f.onsubmit = (e) => { e.preventDefault();
      const c = (v) => (v === '' || v == null ? null : Math.round(Number(v) * 100));
      const patch = { billing_enabled: f.billing_enabled.checked, active: f.active.checked };
      if (f.price_once) patch.price_once_cents = c(f.price_once.value);
      if (f.price_month) { patch.price_month_cents = c(f.price_month.value); patch.price_year_cents = c(f.price_year.value); }
      busy(f.querySelector('[type=submit]'), async () => { await api.updatePlan(f.dataset.plan, patch); toast('Tarif enregistré (historique conservé)'); });
    }));
    root.querySelectorAll('[data-bill]').forEach((c) => (c.onchange = () => busy(null, async () => {
      try { await api.updateService(c.dataset.bill, { billing_enabled: c.checked }); toast(c.checked ? 'Service payant' : 'Service gratuit pour tous'); }
      catch (e) { c.checked = !c.checked; throw e; }
    })));
    root.querySelectorAll('[data-ps]').forEach((c) => (c.onchange = () => busy(null, async () => {
      const [plan, svcKey] = c.dataset.ps.split('|'); await api.setPlanService(plan, svcKey, c.checked); toast('Formule mise à jour');
    })));
    root.querySelector('#newPromo')?.addEventListener('click', () => promoSheet(api, null, plans, draw));
    root.querySelectorAll('[data-promo]').forEach((b) => (b.onclick = () => promoSheet(api, promos.find((p) => p.id === b.dataset.promo), plans, draw)));
    root.querySelectorAll('[data-rev]').forEach((b) => (b.onclick = async () => {
      if (await confirmSheet('Retirer cette formule ?', '', { ok: 'Retirer', danger: true })) busy(b, async () => { await api.adminRevokeEntitlement(b.dataset.rev); toast('Retirée'); draw(); });
    }));
    root.querySelector('#bulk')?.addEventListener('click', () => bulkGrant(api, draw));
  };
  await draw();
}

function promoSheet(api, p, plans, done) {
  const d = (x) => (x ? new Date(x).toISOString().slice(0, 10) : '');
  const s = sheet(h`<h2>${p ? 'Modifier la promotion' : 'Nouvelle promotion'}</h2><form id="p">
    <label class="field"><span>Nom</span><input class="input" name="name" maxlength="120" required value="${p?.name || ''}"></label>
    <label class="field"><span>Code (facultatif, majuscules)</span><input class="input" name="code" maxlength="30" pattern="[A-Z0-9_]{3,30}" title="Lettres majuscules, chiffres ou _" value="${p?.code || ''}"></label>
    <div class="row"><label class="field grow"><span>Type</span><select class="input" name="kind">
      ${[['percent', 'Remise en %'], ['amount', 'Remise en €'], ['free_days', 'Jours offerts']].map(([k, l]) => h`<option value="${k}" ${p?.kind === k ? raw('selected') : ''}>${l}</option>`)}</select></label>
      <label class="field grow"><span>Valeur</span><input class="input" name="value" type="number" min="1" step="0.01" required value="${p ? (p.kind === 'amount' ? p.value / 100 : p.value) : ''}"></label></div>
    <label class="field"><span>Formule concernée</span><select class="input" name="plan_key"><option value="">Toutes</option>
      ${plans.map((x) => h`<option value="${x.key}" ${p?.plan_key === x.key ? raw('selected') : ''}>${x.name}</option>`)}</select></label>
    <div class="row"><label class="field grow"><span>Début</span><input class="input" type="date" name="starts" value="${d(p?.starts_at) || d(new Date())}" required></label>
      <label class="field grow"><span>Fin</span><input class="input" type="date" name="ends" value="${d(p?.ends_at)}"></label></div>
    <label class="field"><span>Utilisations maximum (facultatif)</span><input class="input" name="max_uses" type="number" min="1" value="${p?.max_uses || ''}"></label>
    <label class="row small" style="gap:6px;margin-bottom:12px"><input type="checkbox" name="active" ${!p || p.active ? raw('checked') : ''}> Active</label>
    <button class="btn" type="submit">Enregistrer</button></form>`);
  s.el.querySelector('#p').onsubmit = (e) => { e.preventDefault(); const f = e.target; const v = formData(f);
    const row = { id: p?.id, name: v.name, code: v.code || null, kind: v.kind,
      value: v.kind === 'amount' ? Math.round(Number(v.value) * 100) : Math.round(Number(v.value)),
      plan_key: v.plan_key || null, starts_at: new Date(v.starts + 'T00:00:00').toISOString(),
      ends_at: v.ends ? new Date(v.ends + 'T23:59:59').toISOString() : null, max_uses: v.max_uses ? Number(v.max_uses) : null, active: f.active.checked };
    if (row.kind === 'percent' && row.value > 100) return toast('Une remise ne peut pas dépasser 100 %', true);
    busy(f.querySelector('button'), async () => { await api.savePromotion(row); s.close(); toast('Promotion enregistrée'); done(); });
  };
}

async function bulkGrant(api, done) {
  const drivers = await api.adminListProfiles({ role: 'driver', limit: 500 });
  const s = sheet(h`<h2>Choisir les chauffeurs</h2>
    <input class="input" id="flt" placeholder="Filtrer" style="margin-bottom:8px">
    <div id="lst" style="max-height:45vh;overflow:auto">${drivers.map((d) => h`<label class="row small" style="gap:8px;padding:6px 0" data-name="${(fullName(d) + ' ' + (d.email || '')).toLowerCase()}">
      <input type="checkbox" value="${d.id}"> ${fullName(d)} <span class="faint">${d.email || ''}</span></label>`)}</div>
    <button class="btn" id="next" style="margin-top:12px">Continuer</button>`);
  s.el.querySelector('#flt').oninput = (e) => s.el.querySelectorAll('[data-name]').forEach((l) => (l.style.display = l.dataset.name.includes(e.target.value.toLowerCase()) ? '' : 'none'));
  s.el.querySelector('#next').onclick = () => {
    const ids = [...s.el.querySelectorAll('input[type=checkbox]:checked')].map((c) => c.value);
    if (!ids.length) return toast('Cochez au moins un chauffeur', true);
    s.close(); grantSheet(api, ids, done);
  };
}

// ---------------------------------------------------------------- Administrateurs
export async function admins(ctx) {
  const { api, root, state } = ctx;
  if (!can(state, 'admins')) return denied(root);
  const mine = state.admin.is_owner ? Object.keys(PERMS) : state.admin.permissions;
  const draw = async () => {
    const list = await api.adminListAdmins();
    if (!ctx.isCurrent()) return;
    mount(root, h`<div class="screen no-tabs">${topbar('Administrateurs')}
      <div class="list">${list.map((a) => h`<div class="item" style="align-items:flex-start"><div class="grow">
        <div class="row between"><b>${fullName(a.profile)}</b>${a.is_owner ? h`<span class="pill accepted">Principal</span>` : ''}</div>
        <div class="small muted">${a.profile?.email || ''}</div>
        <div class="tiny faint">${a.is_owner ? 'Tous les droits' : (a.permissions.map((p) => PERMS[p]?.split(' (')[0] || p).join(' · ') || 'Aucune permission')}</div>
        ${a.is_owner || a.user_id === state.profile.id ? '' : h`<div class="row" style="gap:8px;margin-top:8px"><button class="btn small ghost shrink" data-edit="${a.user_id}">Permissions</button>
          <button class="btn small danger shrink" data-rm="${a.user_id}">Retirer</button></div>`}</div></div>`)}</div>
      <button class="btn" id="add" style="margin-top:12px">${icon('plus', 18)} Ajouter un administrateur</button>
      <p class="hint">La personne doit d'abord avoir créé un compte dans l'application.</p></div>`);
    const form = (a) => {
      const s = sheet(h`<h2>${a ? 'Permissions de ' + fullName(a.profile) : 'Nouvel administrateur'}</h2><form id="a">
        ${a ? '' : h`<label class="field"><span>E-mail du compte</span><input class="input" type="email" name="email" required></label>`}
        ${Object.entries(PERMS).filter(([k]) => mine.includes(k)).map(([k, l]) => h`<label class="row small" style="gap:8px;padding:5px 0">
          <input type="checkbox" name="perm" value="${k}" ${a?.permissions.includes(k) ? raw('checked') : ''}> ${l}</label>`)}
        <button class="btn" type="submit" style="margin-top:10px">Enregistrer</button></form>`);
      s.el.querySelector('#a').onsubmit = (e) => { e.preventDefault();
        const perms = [...e.target.querySelectorAll('[name=perm]:checked')].map((c) => c.value);
        busy(e.target.querySelector('[type=submit]'), async () => { await api.adminUpsert(a ? a.profile.email : e.target.email.value, perms); s.close(); toast('Permissions enregistrées'); draw(); });
      };
    };
    root.querySelector('#add').onclick = () => form(null);
    root.querySelectorAll('[data-edit]').forEach((b) => (b.onclick = () => form(list.find((x) => x.user_id === b.dataset.edit))));
    root.querySelectorAll('[data-rm]').forEach((b) => (b.onclick = async () => {
      if (await confirmSheet('Retirer cet administrateur ?', 'Son compte utilisateur est conservé.', { ok: 'Retirer', danger: true })) busy(b, async () => { await api.adminRemove(b.dataset.rm); toast('Administrateur retiré'); draw(); });
    }));
  };
  await draw();
}

// ---------------------------------------------------------------- Journal
const ACTIONS = { compte_suspendu: 'Compte suspendu', compte_reactive: 'Compte réactivé', document_valide: 'Document validé', document_refuse: 'Document refusé', insert: 'Création', update: 'Modification', delete: 'Suppression' };
const TYPES = { profile: 'Compte', driver_document: 'Document', plans: 'Tarif', platform_services: 'Service', plan_services: 'Contenu d\'une formule', promotions: 'Promotion', entitlements: 'Gratuité / essai', billing_overrides: 'Facturation d\'un compte', platform_settings: 'Paramètre', admins: 'Administrateur' };
export async function journal(ctx) {
  const { api, root, state, query } = ctx;
  if (!can(state, 'audit')) return denied(root);
  let rows = await api.adminAudit({ type: query.type || '' });
  const draw = () => {
    mount(root, h`<div class="screen no-tabs">${topbar(query.type ? 'Historique : ' + (TYPES[query.type] || query.type) : 'Journal des actions')}
      ${rows.length ? h`<div class="list">${rows.map((r) => h`<details class="item" style="display:block"><summary class="row between" style="cursor:pointer">
          <span><b class="small">${ACTIONS[r.action] || r.action}</b> · <span class="small">${TYPES[r.target_type] || r.target_type || ''}</span></span>
          <span class="tiny faint">${new Date(r.at).toLocaleString('fr-FR')}</span></summary>
          <pre class="tiny" style="white-space:pre-wrap;word-break:break-word;background:#f4f6f9;padding:8px;border-radius:8px;margin-top:6px">${JSON.stringify(r.details, null, 1)}</pre>
          <div class="tiny faint">Auteur : ${r.actor_id || 'système'} · cible : ${r.target_id || '—'}</div></details>`)}</div>
        <button class="btn ghost" id="more" style="margin-top:12px">Plus ancien</button>` : h`<div class="card flat">${empty('🧾', 'Journal vide')}</div>`}
      <p class="hint">Ce journal ne peut être ni modifié ni effacé, même par l'administrateur principal.</p></div>`);
    root.querySelector('#more')?.addEventListener('click', (e) => busy(e.target, async () => {
      const older = await api.adminAudit({ before: rows[rows.length - 1].id, type: query.type || '' });
      if (!older.length) return toast('Rien de plus ancien');
      rows = rows.concat(older); draw();
    }));
  };
  draw();
}

// ---------------------------------------------------------------- Paramètres
export async function settings(ctx) {
  const { api, root, state } = ctx;
  if (!can(state, 'settings')) return denied(root);
  const list = await api.listSettings();
  const get = (k, d) => list.find((s) => s.key === k)?.value ?? d;
  mount(root, h`<div class="screen no-tabs">${topbar('Paramètres')}
    <form class="card" id="f"><label class="field"><span>Durée de l'essai (jours)</span><input class="input" name="trial_days" type="number" min="0" max="365" value="${get('trial_days', 14)}"></label>
      <label class="field"><span>E-mail de contact affiché aux utilisateurs</span><input class="input" type="email" name="support_email" value="${get('support_email', '')}"></label>
      <button class="btn" type="submit">Enregistrer</button></form></div>`);
  root.querySelector('#f').onsubmit = (e) => { e.preventDefault(); const v = formData(e.target);
    busy(e.target.querySelector('button'), async () => {
      await api.saveSetting('trial_days', Number(v.trial_days || 0));
      await api.saveSetting('support_email', v.support_email || '');
      toast('Paramètres enregistrés');
    }); };
}

// ---------------------------------------------------------------- Incidents (SOS et signalements)
const INC_STATUS = { open: ['Ouvert', 'pending'], acknowledged: ['Pris en charge', 'accepted'], resolved: ['Résolu', 'completed'],
  investigating: ['En examen', 'accepted'], closed: ['Clos', 'completed'] };
const REPORT_LABEL = { comportement: 'Comportement', conduite: 'Conduite dangereuse', harcelement: 'Harcèlement', securite: 'Sentiment d\'insécurité',
  fraude: 'Fraude / paiement', vehicule: 'Véhicule', autre: 'Autre' };
export async function incidents(ctx) {
  const { api, root, state } = ctx;
  if (!can(state, 'incidents')) return denied(root);
  let all = false;
  const draw = async () => {
    const d = await api.adminListIncidents(all ? 'all' : 'open');
    if (!ctx.isCurrent()) return;
    const items = [...d.alerts, ...d.reports].sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
    mount(root, h`<div class="screen no-tabs">${topbar('Sécurité et incidents')}
      <div class="seg" style="margin-bottom:12px"><button data-f="0" class="${all ? '' : 'on'}">À traiter</button><button data-f="1" class="${all ? 'on' : ''}">Tout</button></div>
      ${items.length ? h`<div class="list">${items.map((i) => h`<a class="item chev" href="#/admin/incident/${i.kind === 'sos' ? '' : 'r-'}${i.id}">
        <span class="avatar" style="width:38px;height:38px;${i.kind === 'sos' ? 'background:var(--red-soft);color:var(--red)' : ''}">${i.kind === 'sos' ? '🚨' : '⚠️'}</span>
        <div class="grow"><b>${i.kind === 'sos' ? `SOS · ${i.user?.name || 'Compte supprimé'}` : `${REPORT_LABEL[i.category]} · ${i.reported?.name || 'Compte supprimé'}`}</b>
          <div class="small muted">${dateShort(i.created_at)} ${new Date(i.created_at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}${i.kind === 'report' ? ` · par ${i.reporter?.name || '—'}` : ''}</div></div>
        <span class="pill ${INC_STATUS[i.status][1]}">${INC_STATUS[i.status][0]}</span></a>`)}</div>`
        : h`<div class="card flat">${empty('✅', 'Rien à traiter', 'Les alertes SOS et signalements apparaîtront ici, avec une notification.')}</div>`}
    </div>`);
    root.querySelectorAll('[data-f]').forEach((b) => (b.onclick = () => { all = b.dataset.f === '1'; draw(); }));
  };
  await draw();
}

export async function incident(ctx) {
  const { api, root, state, params } = ctx;
  if (!can(state, 'incidents')) return denied(root);
  const isReport = params.id.startsWith('r-');
  const id = isReport ? params.id.slice(2) : params.id;
  const kind = isReport ? 'report' : 'sos';
  const person = (p, label) => (p ? h`<div class="item"><div class="grow"><div class="tiny muted">${label}</div><b>${p.name}</b>
    <div class="small muted">${p.role === 'driver' ? 'Chauffeur' : 'Client'}${p.suspended ? ' · suspendu' : ''}</div></div>
    ${p.phone ? h`<a class="icon-btn" href="tel:${p.phone}" aria-label="Appeler">${icon('phone', 18)}</a>` : ''}
    ${can(state, 'accounts') ? h`<a class="icon-btn" href="#/admin/compte/${p.id}" aria-label="Fiche du compte">${icon('user', 18)}</a>` : ''}</div>` : h`<div class="item muted">${label} : compte supprimé</div>`);
  let loc = null, log = [];
  const draw = async () => {
    const d = isReport ? await api.adminGetReport(id) : await api.adminGetAlert(id, false);
    if (!ctx.isCurrent()) return;
    const statuses = isReport ? ['open', 'investigating', 'closed'] : ['open', 'acknowledged', 'resolved'];
    mount(root, h`<div class="screen no-tabs">${topbar(isReport ? 'Signalement' : 'Alerte SOS')}
      <div class="card ${isReport ? '' : 'dark'}"><div class="row between"><b>${isReport ? REPORT_LABEL[d.category] : '🚨 SOS'}</b>
        <span class="pill ${INC_STATUS[d.status][1]}">${INC_STATUS[d.status][0]}</span></div>
        <div class="small" style="opacity:.75">${dateShort(d.created_at)} à ${new Date(d.created_at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}</div>
        ${isReport ? h`<p style="white-space:pre-wrap">${d.description}</p>${d.previous ? h`<div class="banner danger small">${d.previous} autre(s) signalement(s) visant cette personne</div>` : ''}` : ''}</div>
      <div class="list">${isReport ? h`${person(d.reported, 'Personne signalée')}${person(d.reporter, 'Auteur du signalement')}` : h`${person(d.user, 'A déclenché l\'alerte')}${person(d.other, 'Autre personne de la course')}`}</div>
      ${d.booking ? h`<div class="card small"><b>Course</b><div>${dateTime(d.booking.pickup_at)} · ${d.booking.pickup_address}${d.booking.dropoff_address ? ` → ${d.booking.dropoff_address}` : ''}</div></div>` : ''}
      ${!isReport ? h`<div class="card"><b>Position</b>
        ${!d.location_shared ? h`<p class="small muted">La personne n'a pas joint sa position.</p>`
          : loc ? (loc.lat != null ? h`<p class="small"><a class="link" href="https://www.openstreetmap.org/?mlat=${loc.lat}&mlon=${loc.lng}#map=17/${loc.lat}/${loc.lng}" target="_blank" rel="noopener">Ouvrir la carte</a> · précision ${loc.accuracy_m ?? '?'} m</p>` : h`<p class="small muted">Position effacée (plus de 30 jours).</p>`)
          : h`<p class="small muted">Chaque consultation est enregistrée (date, personne). N'affichez la position que pour traiter l'alerte.</p><button class="btn ghost small" id="loc">Afficher la position</button>`}
        ${log.length ? h`<div class="tiny muted" style="margin-top:8px">Consultations : ${log.map((l) => `${l.viewer} le ${dateTime(l.at)}`).join(' · ')}</div>` : ''}</div>
      ${d.trusted?.length ? h`<div class="section-title">Contacts de confiance</div><div class="list">${d.trusted.map((t) => h`<a class="item" href="tel:${t.phone}">${icon('phone', 18)}<div class="grow"><b>${t.name}</b><div class="small muted">${t.phone}</div></div></a>`)}</div>` : ''}` : ''}
      <div class="section-title">Traitement</div>
      <form class="card" id="f"><label class="field"><span>Statut</span><select class="input" name="status">${statuses.map((s) => h`<option value="${s}" ${s === d.status ? 'selected' : ''}>${INC_STATUS[s][0]}</option>`)}</select></label>
        <label class="field"><span>Note interne</span><textarea class="input" name="note" rows="3" maxlength="2000">${d.admin_note || ''}</textarea></label>
        <button class="btn" type="submit">Enregistrer</button></form>
      <p class="hint">Pour suspendre un compte, ouvrez sa fiche (icône personne). Toutes les actions sont inscrites au journal.</p>
    </div>`);
    root.querySelector('#loc')?.addEventListener('click', (e) => busy(e.target, async () => {
      loc = await api.adminGetAlert(id, true); log = await api.adminLocationLog(id); draw();
    }));
    const f = root.querySelector('#f');
    f.onsubmit = (e) => { e.preventDefault(); busy(f.querySelector('button'), async () => {
      await api.adminHandleIncident(kind, id, f.status.value, f.note.value.trim()); toast('Enregistré'); draw();
    }); };
  };
  await draw();
}
