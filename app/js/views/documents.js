// Documents professionnels du chauffeur : dépôt, suivi de la vérification, renouvellement.
// Les fichiers sont stockés dans un espace privé : seuls le chauffeur et les administrateurs habilités y accèdent.
import { h, mount, busy, toast, topbar, sheet, confirmSheet, empty, icon } from '../ui.js';
import { dateShort } from '../lib/format.js';
import { DOC_KIND } from './admin.js';

const REQUIRED = ['carte_vtc', 'permis', 'registre_vtc', 'assurance', 'carte_grise', 'kbis_siret'];
const STATUS = { pending: ['En cours de vérification', 'pending'], approved: ['Validé', 'completed'], rejected: ['Refusé', 'cancelled'] };
const MAX = 8 * 1024 * 1024;

export async function driverDocuments(ctx) {
  const { api, root } = ctx;
  const draw = async () => {
    const docs = await api.listMyDocuments();
    if (!ctx.isCurrent()) return;
    const latest = (kind) => docs.find((d) => d.kind === kind);
    const okCount = REQUIRED.filter((k) => latest(k)?.status === 'approved').length;
    mount(root, h`<div class="screen no-tabs">${topbar('Mes documents')}
      <div class="card"><b>${okCount} / ${REQUIRED.length} documents validés</b>
        <div style="height:8px;background:#eef1f5;border-radius:6px;margin-top:8px"><div style="height:8px;border-radius:6px;background:var(--green);width:${(okCount / REQUIRED.length) * 100}%"></div></div>
        <p class="hint">Formats acceptés : PDF, JPG, PNG (8 Mo maximum). Vos documents ne sont visibles que de vous et des administrateurs chargés de la vérification.</p></div>
      <div class="list">${[...REQUIRED, 'piece_identite', 'autre'].map((k) => {
        const d = latest(k);
        const expired = d?.expires_on && new Date(d.expires_on) < new Date();
        return h`<div class="item" style="align-items:flex-start"><div class="grow" style="min-width:0">
          <div class="row between"><b class="small">${DOC_KIND[k]}${REQUIRED.includes(k) ? '' : h` <span class="faint">(facultatif)</span>`}</b>
            ${d ? h`<span class="pill ${STATUS[d.status][1]}">${STATUS[d.status][0]}</span>` : h`<span class="pill">À envoyer</span>`}</div>
          ${d ? h`<div class="tiny muted">${d.file_name || ''} · envoyé le ${dateShort(d.created_at)}${d.expires_on ? ' · expire le ' + dateShort(d.expires_on) : ''}</div>` : ''}
          ${expired ? h`<div class="tiny" style="color:var(--red)">Document expiré : envoyez la nouvelle version.</div>` : ''}
          ${d?.reject_reason ? h`<div class="tiny" style="color:var(--red)">Refusé : ${d.reject_reason}</div>` : ''}
          <div class="row" style="gap:8px;margin-top:8px">
            <button class="btn small shrink ${d ? 'ghost' : ''}" data-up="${k}">${icon(d ? 'share' : 'plus', 16)} ${d ? 'Remplacer' : 'Envoyer'}</button>
            ${d ? h`<button class="btn small ghost shrink" data-view="${d.file_path}">Voir</button>` : ''}
            ${d && d.status !== 'approved' ? h`<button class="icon-btn" data-del="${d.id}" aria-label="Supprimer">${icon('trash', 18)}</button>` : ''}</div>
        </div></div>`;
      })}</div></div>`);

    root.querySelectorAll('[data-up]').forEach((b) => (b.onclick = () => upload(b.dataset.up)));
    root.querySelectorAll('[data-view]').forEach((b) => (b.onclick = () => busy(b, async () => window.open(await api.documentUrl(b.dataset.view), '_blank', 'noopener'))));
    root.querySelectorAll('[data-del]').forEach((b) => (b.onclick = async () => {
      if (!(await confirmSheet('Supprimer ce document ?', 'Vous pourrez en envoyer un autre.', { ok: 'Supprimer', danger: true }))) return;
      busy(b, async () => { await api.removeDocument(docs.find((d) => d.id === b.dataset.del)); toast('Document supprimé'); draw(); });
    }));
  };

  const upload = (kind) => {
    const s = sheet(h`<h2>${DOC_KIND[kind]}</h2><form id="u">
      <label class="field"><span>Fichier (photo ou PDF)</span><input class="input" type="file" name="file" accept="image/jpeg,image/png,image/webp,application/pdf" required></label>
      <label class="field"><span>Date d'expiration (si le document en a une)</span><input class="input" type="date" name="expires"></label>
      <button class="btn" type="submit">Envoyer pour vérification</button></form>`);
    s.el.querySelector('#u').onsubmit = (e) => {
      e.preventDefault();
      const file = e.target.file.files[0];
      if (!file) return toast('Choisissez un fichier', true);
      if (file.size > MAX) return toast('Fichier trop lourd (8 Mo maximum)', true);
      if (!/^(image\/(jpeg|png|webp)|application\/pdf)$/.test(file.type)) return toast('Format non accepté : PDF, JPG ou PNG', true);
      busy(e.target.querySelector('button'), async () => {
        await api.uploadDocument(file, kind, e.target.expires.value || null);
        s.close(); toast('Document envoyé : il sera vérifié par un administrateur'); draw();
      });
    };
  };
  await draw();
}

// Écran affiché à un compte suspendu
export function suspended({ root, state, api }) {
  mount(root, h`<div class="screen no-tabs"><div class="card" style="margin-top:40px">
    <h2>Compte suspendu</h2>
    <p class="muted">Votre compte a été suspendu le ${dateShort(state.profile.suspended_at)}.</p>
    ${state.profile.suspended_reason ? h`<p><b>Motif :</b> ${state.profile.suspended_reason}</p>` : ''}
    <p class="small muted">Vos données sont conservées. Pour toute question, contactez l'administrateur de la plateforme.</p>
    <button class="btn ghost" id="out">Se déconnecter</button></div></div>`);
  root.querySelector('#out').onclick = () => api.signOut();
}
