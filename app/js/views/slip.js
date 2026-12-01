// Bon de réservation : affichage plein écran (à présenter lors d'un contrôle) + PDF.
import { h, mount, busy, toast, topbar, icon, download } from '../ui.js';
import { slipRows, slipMissing, slipPdf } from '../lib/slip.js';
import { getPDFLib } from '../lib/xlsx.js';

export async function driverSlip(ctx) {
  const { api, root, params, state } = ctx;
  const [b, legal] = await Promise.all([api.getBooking(params.id), api.getDriverPrivate()]);
  if (!ctx.isCurrent()) return;
  const missing = slipMissing(b, legal, state.profile);
  const rows = slipRows(b, legal, state.profile);
  mount(root, h`<div class="screen no-tabs">${topbar('Bon de réservation')}
    ${missing.length ? h`<div class="banner danger" style="margin-bottom:12px"><b>Bon incomplet.</b> Il manque :
      <ul style="margin:6px 0 0 18px;padding:0">${missing.map((m) => h`<li>${m}</li>`)}</ul>
      <a class="link" href="#/chauffeur/legal">Compléter mes informations légales</a></div>` : ''}
    <div class="card" id="slip"><div class="row between"><b style="font-size:17px">Réservation préalable VTC</b>
        <span class="tiny faint">Réf. ${String(b.id).slice(0, 8).toUpperCase()}</span></div>
      <div class="tiny muted" style="margin-bottom:6px">Arrêté du 6 août 2025</div>
      ${rows.map(([label, main, sub]) => h`<div style="padding:8px 0;border-top:1px solid #eef1f5">
        <div class="tiny muted" style="text-transform:uppercase;letter-spacing:.03em">${label}</div>
        <b>${main}</b>${sub ? h`<div class="small">${sub}</div>` : ''}</div>`)}
      <div style="padding-top:8px;border-top:1px solid #eef1f5" class="small"><b>Destination :</b> ${b.dropoff_address}</div>
    </div>
    <button class="btn" id="pdf" style="margin-top:12px">${icon('download', 18)} Télécharger le PDF</button>
    <button class="btn ghost" id="share" style="margin-top:8px">${icon('share', 18)} Envoyer le bon</button>
    <p class="hint">À présenter, sur ce téléphone ou imprimé, en cas de contrôle. Les informations du client et l'heure de réservation sont figées au moment de la demande.</p>
  </div>`);
  const makePdf = async () => {
    const bytes = await slipPdf(await getPDFLib(), b, legal, state.profile, state.driver);
    return new Blob([bytes], { type: 'application/pdf' });
  };
  const name = `bon-reservation-${String(b.id).slice(0, 8)}.pdf`;
  root.querySelector('#pdf').onclick = (e) => busy(e.currentTarget, async () => download(name, await makePdf()));
  root.querySelector('#share').onclick = (e) => busy(e.currentTarget, async () => {
    const file = new File([await makePdf()], name, { type: 'application/pdf' });
    if (navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file], title: 'Bon de réservation' }); } catch {} }
    else { download(name, file); toast('PDF téléchargé'); }
  });
}
