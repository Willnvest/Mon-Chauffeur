// Accueil public, connexion, inscription, carte chauffeur (QR code)
import { proPageBlock } from './pro.js';
import { h, raw, mount, busy, toast, formData, avatar, icon, sheet } from '../ui.js';
import { STATUS_LABEL } from '../lib/format.js';
import { APP_NAME } from '../config.js';

export async function welcome({ root }) {
  mount(root, h`<div class="screen no-tabs">
    <div class="hero" style="padding-bottom:40px;text-align:left">
      <div class="pill lime plain" style="margin-top:8px">${APP_NAME}</div>
      <h1 style="color:#fff;font-size:30px;margin-top:18px">Votre chauffeur,<br>en direct.</h1>
      <p class="muted" style="margin-top:10px">Retrouvez les chauffeurs VTC que vous appréciez et réservez-les directement.</p>
    </div>
    <div class="col" style="margin-top:22px">
      <a class="btn" href="#/inscription?role=client">${icon('user')} Je suis client</a>
      <a class="btn lime" href="#/inscription?role=driver">${icon('car')} Je suis chauffeur</a>
      <a class="btn ghost" href="#/connexion">J'ai déjà un compte</a>
    </div>
    <div class="card flat" style="margin-top:22px">
      <h3>Comment ça marche ?</h3>
      <ol class="small muted" style="padding-left:18px;margin:8px 0 0">
        <li>Votre chauffeur vous présente son QR code.</li>
        <li>Vous le scannez avec l'appareil photo de votre téléphone.</li>
        <li>Vous créez votre compte : le chauffeur est ajouté à vos contacts.</li>
        <li>Vous le réservez ensuite directement, quand vous voulez.</li>
      </ol>
    </div>
    <p class="tiny faint center" style="margin-top:18px">Application indépendante, sans lien avec les plateformes de VTC.<br><a href="#/confidentialite">Confidentialité</a></p>
  </div>`);
}

export async function login({ root, api }) {
  mount(root, h`<div class="screen no-tabs">
    <div class="topbar"><button class="icon-btn" data-back aria-label="Retour">${icon('back')}</button><h2>Connexion</h2></div>
    <form class="card" id="f" novalidate>
      <label class="field"><span>Adresse e-mail</span><input class="input" name="email" type="email" autocomplete="email" inputmode="email" required></label>
      <label class="field"><span>Mot de passe</span><input class="input" name="password" type="password" autocomplete="current-password" required></label>
      <button class="btn" type="submit">Se connecter</button>
      <div class="center" style="margin-top:8px"><a class="link" href="#/mot-de-passe">Mot de passe oublié ?</a></div>
    </form>
    <p class="center small muted" style="margin-top:18px">Pas encore de compte ? <a class="link" href="#/">Créer un compte</a></p>
  </div>`);
  const f = root.querySelector('#f');
  f.onsubmit = (e) => {
    e.preventDefault();
    const d = formData(f);
    if (!d.email || !d.password) return toast('Renseignez votre e-mail et votre mot de passe', true);
    busy(f.querySelector('button[type=submit]'), () => api.signIn(d.email, d.password));
  };
}

export async function signup({ root, api, query }) {
  const role = query.role === 'driver' ? 'driver' : 'client';
  mount(root, h`<div class="screen no-tabs">
    <div class="topbar"><button class="icon-btn" data-back aria-label="Retour">${icon('back')}</button>
      <h2>${role === 'driver' ? 'Compte chauffeur' : 'Créer mon compte'}</h2></div>
    ${localStorage.getItem('pendingDriverCode') && role === 'client' ? h`<div class="banner ok" style="margin-bottom:12px">Votre chauffeur sera ajouté automatiquement à vos contacts.</div>` : ''}
    <form class="card" id="f" novalidate>
      <div class="row"><label class="field grow"><span>Prénom</span><input class="input" name="first_name" autocomplete="given-name" required maxlength="80"></label>
        <label class="field grow"><span>Nom</span><input class="input" name="last_name" autocomplete="family-name" required maxlength="80"></label></div>
      <label class="field"><span>Téléphone</span><input class="input" name="phone" type="tel" autocomplete="tel" inputmode="tel" maxlength="30" placeholder="06 12 34 56 78"></label>
      <label class="field"><span>Adresse e-mail</span><input class="input" name="email" type="email" autocomplete="email" inputmode="email" required></label>
      <label class="field"><span>Mot de passe</span><input class="input" name="password" type="password" autocomplete="new-password" minlength="8" required>
        <div class="hint">8 caractères minimum.</div></label>
      <label class="row small" style="margin:4px 2px 16px;align-items:flex-start"><input type="checkbox" name="cgu" style="width:22px;height:22px;flex:none">
        <span>J'accepte que mes informations soient utilisées pour la mise en relation avec ${role === 'driver' ? 'mes clients' : 'mes chauffeurs'} (<a href="#/confidentialite">confidentialité</a>).</span></label>
      <button class="btn ${role === 'driver' ? 'lime' : ''}" type="submit">Créer mon compte</button>
    </form>
    <p class="center small muted" style="margin-top:18px">Déjà inscrit ? <a class="link" href="#/connexion">Se connecter</a></p>
  </div>`);
  const f = root.querySelector('#f');
  f.onsubmit = (e) => {
    e.preventDefault();
    const d = formData(f);
    if (!d.first_name || !d.last_name) return toast('Indiquez votre prénom et votre nom', true);
    if (!/^\S+@\S+\.\S+$/.test(d.email)) return toast('Adresse e-mail invalide', true);
    if ((d.password || '').length < 8) return toast('Mot de passe : 8 caractères minimum', true);
    if (!d.cgu) return toast('Merci d\'accepter les conditions d\'utilisation', true);
    busy(f.querySelector('button[type=submit]'), async () => {
      const r = await api.signUp({ email: d.email, password: d.password, role, first_name: d.first_name, last_name: d.last_name, phone: d.phone || null });
      if (r.needsConfirmation) {
        mount(root, h`<div class="screen no-tabs"><div class="card center" style="margin-top:40px">
          <div style="font-size:44px">✉️</div><h2>Vérifiez vos e-mails</h2>
          <p class="muted">Un lien de confirmation a été envoyé à <b>${d.email}</b>. Ouvrez-le, puis revenez ici pour vous connecter.</p>
          <a class="btn" href="#/connexion">Se connecter</a></div></div>`);
      }
    });
  };
}

export async function forgot({ root, api }) {
  mount(root, h`<div class="screen no-tabs">
    <div class="topbar"><button class="icon-btn" data-back aria-label="Retour">${icon('back')}</button><h2>Mot de passe oublié</h2></div>
    <form class="card" id="f"><p class="muted small" style="margin-top:0">Saisissez votre e-mail : vous recevrez un lien pour choisir un nouveau mot de passe.</p>
      <label class="field"><span>Adresse e-mail</span><input class="input" name="email" type="email" required></label>
      <button class="btn">Envoyer le lien</button></form></div>`);
  const f = root.querySelector('#f');
  f.onsubmit = (e) => { e.preventDefault(); busy(f.querySelector('button'), async () => { await api.resetPassword(formData(f).email); toast('E-mail envoyé si un compte existe'); }); };
}

export async function newPassword({ root, api, go, home }) {
  mount(root, h`<div class="screen no-tabs"><div class="topbar"><h2>Nouveau mot de passe</h2></div>
    <form class="card" id="f"><label class="field"><span>Nouveau mot de passe</span><input class="input" name="p" type="password" minlength="8" autocomplete="new-password" required></label>
    <button class="btn">Enregistrer</button></form></div>`);
  const f = root.querySelector('#f');
  f.onsubmit = (e) => {
    e.preventDefault();
    const p = formData(f).p;
    if (p.length < 8) return toast('8 caractères minimum', true);
    busy(f.querySelector('button'), async () => { await api.updatePassword(p); toast('Mot de passe modifié'); go(home()); });
  };
}

/** Page ouverte par le QR code du chauffeur (accessible sans compte) */
export async function driverCardPublic({ root, api, params, state, go }) {
  const code = params.code.toUpperCase();
  const [d, proPage] = await Promise.all([api.getDriverCard(code), api.getDriverProPage(code).catch(() => null)]);
  if (!d) {
    mount(root, h`<div class="screen no-tabs"><div class="card center" style="margin-top:40px"><h2>Chauffeur introuvable</h2>
      <p class="muted">Ce QR code ne correspond à aucun chauffeur.</p><a class="btn" href="#/">Accueil</a></div></div>`);
    return;
  }
  const p = { id: d.driver_id, first_name: d.first_name, last_name: d.last_initial, avatar_url: d.avatar_url };
  const vehicle = [d.vehicle_brand, d.vehicle_model].filter(Boolean).join(' ');
  const isClient = state.profile?.role === 'client';
  const isDriver = state.profile?.role === 'driver';
  mount(root, h`<div class="screen no-tabs">
    <div class="hero" style="background:${raw(/^#[0-9a-f]{6}$/i.test(d.card_color) ? d.card_color : '#0f1729')}">
      ${avatar(p, { size: 'lg', status: d.status })}
      <h1 style="color:#fff;margin-top:10px">${d.first_name} ${d.last_initial}.</h1>
      <div class="muted small">Chauffeur VTC · ${d.completed_rides} course${d.completed_rides > 1 ? 's' : ''} via l'application</div>
      ${d.card_tagline ? h`<p style="margin:10px 0 0">${d.card_tagline}</p>` : ''}
      <div style="margin-top:10px"><span class="pill ${d.status}">${STATUS_LABEL[d.status]}</span></div>
    </div>
    <div class="hero-card col">
      ${vehicle ? h`<div class="card"><div class="row">${icon('car')}<div class="grow"><b>${vehicle}</b>
        <div class="small muted">${[d.vehicle_color, d.vehicle_type, d.vehicle_seats ? d.vehicle_seats + ' places' : ''].filter(Boolean).join(' · ')}</div></div></div>
        ${d.vehicle_photo_url ? h`<img class="vehicle-photo" style="margin-top:12px" src="${d.vehicle_photo_url}" alt="Véhicule">` : ''}</div>` : ''}
      ${d.bio ? h`<div class="card"><p style="margin:0">${d.bio}</p></div>` : ''}
      ${d.languages?.length || d.amenities?.length ? h`<div class="card">
        ${d.languages?.length ? h`<div class="small muted">Langues : ${d.languages.join(', ')}</div>` : ''}
        ${d.amenities?.length ? h`<div class="chips" style="margin-top:10px">${d.amenities.map((a) => h`<span class="chip">${a}</span>`)}</div>` : ''}</div>` : ''}
      ${proPageBlock(proPage)}
    </div>
    <div style="height:110px"></div>
    <div class="sticky-actions col">
      ${isDriver ? h`<div class="banner info">Vous êtes connecté avec un compte chauffeur.</div>`
        : isClient ? h`<button class="btn" id="add">Ajouter ${d.first_name} à mes chauffeurs</button>`
        : h`<button class="btn" id="join">Créer mon compte et ajouter ${d.first_name}</button>
            <a class="btn ghost" href="#/connexion" id="log">J'ai déjà un compte</a>`}
    </div></div>`);
  const remember = () => localStorage.setItem('pendingDriverCode', code);
  root.querySelector('#join')?.addEventListener('click', () => { remember(); go('/inscription?role=client'); });
  root.querySelector('#log')?.addEventListener('click', remember);
  const add = root.querySelector('#add');
  if (add) add.onclick = () => busy(add, async () => {
    const id = await api.addDriverByCode(code);
    toast(`${d.first_name} est dans vos chauffeurs`);
    go(`/client/chauffeur/${id}`);
  });
}

export async function privacy({ root }) {
  mount(root, h`<div class="screen no-tabs">
    <div class="topbar"><button class="icon-btn" data-back aria-label="Retour">${icon('back')}</button><h2>Confidentialité</h2></div>
    <div class="card small">
      <p><b>Données collectées :</b> nom, prénom, téléphone, e-mail, photo facultative ; pour les chauffeurs, informations professionnelles et de facturation ; réservations, messages et factures.</p>
      <p><b>Finalité :</b> permettre la mise en relation directe entre un client et ses chauffeurs, la réservation, la messagerie et la facturation.</p>
      <p><b>Qui voit quoi :</b> un client ne voit que les chauffeurs qu'il a ajoutés ; un chauffeur ne voit que ses propres clients. Les informations réglementaires du chauffeur restent privées.</p>
      <p><b>Conservation :</b> les factures émises sont conservées 10 ans (obligation légale). Les autres données sont conservées tant que le compte est actif.</p>
      <p><b>Vos droits :</b> accès, rectification, export (menu Sauvegarde) et suppression : contactez le responsable de l'application.</p>
      <p><b>Hébergement :</b> Supabase (base de données, Union européenne selon la région choisie) et GitHub Pages (application).</p>
    </div></div>`);
}

export { sheet };
