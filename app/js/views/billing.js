// Facturation : liste, édition des brouillons, émission, avoirs, PDF, Excel, envoi
import { h, raw, mount, busy, toast, icon, topbar, sheet, formData, confirmSheet, empty, download, fullName } from '../ui.js';
import { eur, dateShort, isoDate } from '../lib/format.js';
import { computeTotals, lineTotal, validateForIssue, htFromTtc } from '../lib/invoice.js';
import { invoicePdf } from '../lib/pdf.js';
import { facturxXml, facturxPdf } from '../lib/facturx.js';
import { xlsx, getJSZip, getPDFLib } from '../lib/xlsx.js';

const PAY = { especes: 'Espèces', carte: 'Carte bancaire', virement: 'Virement', autre: 'Autre' };
const docName = (inv) => (inv.kind === 'credit_note' ? 'Avoir' : 'Facture');
const fileName = (inv) => `${docName(inv).toLowerCase()}-${inv.number || 'brouillon'}.pdf`;

/** Informations vendeur « en direct » pour l'aperçu d'un brouillon (figées à l'émission côté serveur) */
async function liveSeller(api, state) {
  const priv = await api.getDriverPrivate();
  return { ...priv, first_name: state.profile.first_name, last_name: state.profile.last_name, phone: state.profile.phone, email: state.profile.email };
}

async function pdfBlob(inv, lines, opts) {
  const PDFLib = await getPDFLib();
  const bytes = await invoicePdf(PDFLib, inv, lines, opts);
  return new Blob([bytes], { type: 'application/pdf' });
}

/** Partage du PDF (e-mail, WhatsApp, SMS…) via le menu de partage du téléphone ; sinon téléchargement */
async function sharePdf(inv, blob, text) {
  const file = new File([blob], fileName(inv), { type: 'application/pdf' });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: `${docName(inv)} ${inv.number}`, text }); return true; }
    catch (e) { if (e.name === 'AbortError') return false; }
  }
  download(file.name, blob);
  toast('PDF téléchargé : joignez-le à votre e-mail');
  return false;
}

// ---------------------------------------------------------------- Liste (chauffeur)
export async function list(ctx) {
  const { api, root, go, query } = ctx;
  let filter = 'all';
  // Facture à créer depuis l'historique ? (#/chauffeur/factures?nouvelle=1)
  const all = await api.listInvoices();
  const draw = () => {
    const rows = all.filter((i) => filter === 'all' || (filter === 'draft' ? i.status === 'draft' : filter === 'unpaid' ? i.status === 'issued' && !i.paid_at && i.kind === 'invoice' : i.kind === 'credit_note'));
    const year = new Date().getFullYear();
    const issuedYear = all.filter((i) => i.status === 'issued' && i.issue_date?.startsWith(String(year)));
    const totalYear = issuedYear.reduce((s, i) => s + Number(i.total_ttc), 0);
    const unpaid = all.filter((i) => i.status === 'issued' && i.kind === 'invoice' && !i.paid_at).reduce((s, i) => s + Number(i.total_ttc), 0);
    mount(root, h`<div class="screen no-tabs">${topbar('Factures & avoirs', { right: h`<button class="icon-btn" id="xl" aria-label="Exporter en Excel">${icon('download', 20)}</button>` })}
      <div class="stats two"><div class="stat"><b>${eur(totalYear)}</b><span>Facturé en ${year} (net des avoirs)</span></div>
        <div class="stat"><b>${eur(unpaid)}</b><span>En attente de paiement</span></div></div>
      <div class="chips" style="margin:12px 0">${[['all', 'Toutes'], ['draft', 'Brouillons'], ['unpaid', 'Non payées'], ['credit', 'Avoirs']].map(([k, l]) =>
        h`<button class="chip ${filter === k ? 'on' : ''}" data-f="${k}">${l}</button>`)}</div>
      ${rows.length ? h`<div class="list">${rows.map((i) => h`<a class="item chev" href="#/chauffeur/facture/${i.id}">${icon('doc')}
        <div class="grow" style="min-width:0"><div class="row between"><b class="ellipsis">${i.number || 'Brouillon'}</b><b>${eur(i.total_ttc)}</b></div>
          <div class="row between small"><span class="muted ellipsis">${i.client_name || 'Client à renseigner'}</span>
          <span class="pill ${i.status === 'draft' ? 'pending' : i.kind === 'credit_note' ? 'cancelled' : i.paid_at ? 'completed' : 'accepted'}">${i.status === 'draft' ? 'Brouillon' : i.kind === 'credit_note' ? 'Avoir' : i.paid_at ? 'Payée' : 'Émise'}</span></div>
          <div class="tiny faint">${i.issue_date ? 'Émise le ' + dateShort(i.issue_date) : 'Créée le ' + dateShort(i.created_at)}</div></div></a>`)}</div>`
        : h`<div class="card flat">${empty('🧾', 'Aucune facture', 'Créez une facture en quelques secondes, ou depuis une course terminée.')}</div>`}
      <div style="height:90px"></div>
      <div class="sticky-actions"><button class="btn" id="new">${icon('plus', 18)} Nouvelle facture</button></div></div>`);
    root.querySelectorAll('[data-f]').forEach((b) => (b.onclick = () => { filter = b.dataset.f; draw(); }));
    root.querySelector('#new').onclick = (e) => busy(e.target, async () => {
      const priv = await api.getDriverPrivate();
      const inv = await api.createInvoice({ service_date: isoDate(new Date()), vat_regime: priv.vat_regime, payment_terms: priv.payment_terms || null });
      go(`/chauffeur/facture/${inv.id}`);
    });
    root.querySelector('#xl').onclick = (e) => busy(e.currentTarget, async () => {
      const issued = all.filter((i) => i.status === 'issued').sort((a, b) => (a.number > b.number ? 1 : -1));
      if (!issued.length) return toast('Aucune facture émise à exporter', true);
      const JSZip = await getJSZip();
      const E = (v) => ({ v: Number(v || 0), fmt: 'eur' });
      const blob = await xlsx(JSZip, [{ name: 'Factures', rows: [
        ['Numéro', 'Type', 'Date d\'émission', 'Date de prestation', 'Client', 'SIREN client', 'Total HT', 'TVA', 'Total TTC', 'Payée le', 'Moyen de paiement'],
        ...issued.map((i) => [i.number, docName(i), { v: i.issue_date, fmt: 'date' }, { v: i.service_date, fmt: 'date' }, i.client_name, i.client_siren || '',
          E(i.total_ht), E(i.total_vat), E(i.total_ttc), i.paid_at ? { v: isoDate(i.paid_at), fmt: 'date' } : '', PAY[i.payment_method] || ''])] }]);
      download(`factures-${isoDate(new Date())}.xlsx`, blob);
      toast('Fichier Excel téléchargé');
    });
  };
  draw();
  void query;
}

// ---------------------------------------------------------------- Éditeur / détail (chauffeur)
export async function editor(ctx) {
  const { api, root, params, go, state } = ctx;
  let { inv, lines, events } = await api.getInvoice(params.id);
  const seller = await liveSeller(api, state);
  const original = inv.original_invoice_id ? (await api.getInvoice(inv.original_invoice_id)).inv : null;
  if (inv.status === 'issued') return issuedView();

  // ---- Brouillon
  let draft = lines.map((l) => ({ ...l }));
  if (!draft.length) draft.push({ description: 'Course VTC', quantity: 1, unit_price_ht: '', vat_rate: inv.vat_regime === 'franchise' ? 0 : Number(seller.vat_rate || 10) });
  const clients = await api.listMyClients().catch(() => []);
  const vatOn = inv.vat_regime !== 'franchise';

  const drawDraft = () => {
    if (!ctx.isCurrent()) return;
    const t = computeTotals(draft.map((l) => ({ ...l, unit_price_ht: Number(l.unit_price_ht || 0) })), inv.vat_regime);
    mount(root, h`<div class="screen no-tabs">${topbar(inv.kind === 'credit_note' ? 'Avoir (brouillon)' : 'Nouvelle facture')}
      ${inv.kind === 'credit_note' && original ? h`<div class="banner info" style="margin-bottom:12px">Avoir sur la facture ${original.number}. Ajustez les montants si l'avoir est partiel (montants négatifs).</div>` : ''}
      <form id="f">
      <div class="card"><b>Client</b>
        ${clients.length && inv.kind !== 'credit_note' ? h`<label class="field" style="margin-top:10px"><span>Choisir parmi mes clients</span>
          <select class="input" id="pick"><option value="">— Saisie libre —</option>${clients.filter((c) => c.client).map((c) => h`<option value="${c.client.id}" ${c.client.id === inv.client_profile_id ? raw('selected') : ''}>${fullName(c.client)}</option>`)}</select></label>` : ''}
        <label class="field"><span>Nom ou raison sociale *</span><input class="input" name="client_name" maxlength="160" value="${inv.client_name || ''}" required></label>
        <label class="field"><span>Adresse</span><textarea class="input" name="client_address" maxlength="300" rows="2">${inv.client_address || ''}</textarea></label>
        <label class="field"><span>E-mail</span><input class="input" type="email" name="client_email" maxlength="200" value="${inv.client_email || ''}"></label>
        <label class="row small" style="gap:10px;margin:6px 0 10px"><input type="checkbox" name="client_is_business" ${inv.client_is_business ? raw('checked') : ''}> Client professionnel (entreprise)</label>
        <label class="field ${inv.client_is_business ? '' : 'hidden'}" id="sirenF"><span>SIREN du client (9 chiffres)</span><input class="input" name="client_siren" inputmode="numeric" pattern="[0-9]{9}" maxlength="9" value="${inv.client_siren || ''}"></label></div>

      <div class="card"><b>Prestation</b>
        <label class="field" style="margin-top:10px"><span>Date de la prestation</span><input class="input" type="date" name="service_date" value="${inv.service_date || isoDate(new Date())}" required></label>
        <div class="row"><label class="field grow"><span>Départ</span><input class="input" name="pickup_address" maxlength="300" value="${inv.pickup_address || ''}"></label></div>
        <label class="field"><span>Arrivée</span><input class="input" name="dropoff_address" maxlength="300" value="${inv.dropoff_address || ''}"></label></div>

      <div class="card"><div class="row between"><b>Lignes</b><span class="tiny muted">Désignation · Qté · Prix ${vatOn ? 'HT' : ''}</span></div>
        <div id="lines" style="margin-top:10px">${draft.map((l, i) => h`<div class="line-edit" data-i="${i}">
          <input class="input" data-k="description" maxlength="300" value="${l.description}" placeholder="Désignation" aria-label="Désignation">
          <input class="input" data-k="quantity" type="number" step="0.01" inputmode="decimal" value="${l.quantity}" aria-label="Quantité">
          <input class="input" data-k="unit_price_ht" type="number" step="0.01" inputmode="decimal" value="${l.unit_price_ht}" placeholder="0,00" aria-label="Prix unitaire">
          <button type="button" class="icon-btn" data-rm="${i}" aria-label="Supprimer la ligne">${icon('trash', 16)}</button></div>`)}</div>
        <div class="row" style="gap:8px"><button type="button" class="btn ghost small" id="addL">${icon('plus', 16)} Ligne</button>
          ${vatOn ? h`<button type="button" class="btn ghost small" id="ttc">Saisir un prix TTC</button>` : ''}</div>
        <dl class="kv" style="margin-top:14px">${vatOn ? h`<dt>Total HT</dt><dd>${eur(t.ht)}</dd><dt>TVA</dt><dd>${eur(t.vat)}</dd>` : ''}
          <dt><b>Total ${vatOn ? 'TTC' : ''}</b></dt><dd><b>${eur(t.ttc)}</b></dd></dl>
        ${vatOn ? '' : h`<p class="hint">Franchise en base de TVA : « TVA non applicable, art. 293 B du CGI » figurera sur la facture.</p>`}</div>

      <div class="card"><b>Paiement</b>
        <label class="field" style="margin-top:10px"><span>Conditions</span><input class="input" name="payment_terms" maxlength="200" value="${inv.payment_terms || 'Paiement à réception'}"></label>
        <label class="field"><span>Moyen de paiement</span><select class="input" name="payment_method"><option value="">—</option>${Object.entries(PAY).map(([k, l]) => h`<option value="${k}" ${inv.payment_method === k ? raw('selected') : ''}>${l}</option>`)}</select></label>
        <label class="field" style="margin:0"><span>Note (facultatif)</span><textarea class="input" name="notes" maxlength="1000" rows="2">${inv.notes || ''}</textarea></label></div>
      </form>
      <div class="btn-row" style="margin-top:4px"><button class="btn ghost" id="del">${icon('trash', 16)} Supprimer</button><button class="btn ghost" id="prev">Aperçu PDF</button></div>
      <div style="height:90px"></div>
      <div class="sticky-actions"><div class="btn-row"><button class="btn ghost" id="save">Enregistrer</button><button class="btn" id="issue">Émettre</button></div></div></div>`);

    const f = root.querySelector('#f');
    const readLines = () => root.querySelectorAll('.line-edit').forEach((row) => {
      const l = draft[Number(row.dataset.i)];
      row.querySelectorAll('[data-k]').forEach((inp) => { l[inp.dataset.k] = inp.dataset.k === 'description' ? inp.value : inp.value === '' ? '' : Number(inp.value); });
    });
    const readHead = () => {
      const v = formData(f);
      Object.assign(inv, {
        client_name: v.client_name || '', client_address: v.client_address || null, client_email: v.client_email || null,
        client_is_business: !!f.client_is_business.checked, client_siren: f.client_is_business.checked ? v.client_siren || null : null,
        service_date: v.service_date, pickup_address: v.pickup_address || null, dropoff_address: v.dropoff_address || null,
        payment_terms: v.payment_terms || null, payment_method: v.payment_method || null, notes: v.notes || null,
      });
    };
    f.addEventListener('input', (e) => { if (e.target.closest('.line-edit')) { readLines(); const tot = computeTotals(draft.map((l) => ({ ...l, unit_price_ht: Number(l.unit_price_ht || 0) })), inv.vat_regime); root.querySelector('.kv dd:last-of-type b').textContent = eur(tot.ttc); } });
    f.client_is_business.onchange = (e) => root.querySelector('#sirenF').classList.toggle('hidden', !e.target.checked);
    root.querySelector('#pick')?.addEventListener('change', (e) => {
      const c = clients.find((x) => x.client?.id === e.target.value)?.client;
      inv.client_profile_id = c ? c.id : null;
      if (c) { f.client_name.value = fullName(c); f.client_email.value = c.email || ''; }
    });
    root.querySelector('#addL').onclick = () => { readLines(); readHead(); draft.push({ description: '', quantity: 1, unit_price_ht: '', vat_rate: vatOn ? Number(seller.vat_rate || 10) : 0 }); drawDraft(); };
    root.querySelectorAll('[data-rm]').forEach((b) => (b.onclick = () => { readLines(); readHead(); draft.splice(Number(b.dataset.rm), 1); drawDraft(); }));
    root.querySelector('#ttc')?.addEventListener('click', () => {
      const s = sheet(h`<h2>Prix TTC payé par le client</h2><form id="tf"><label class="field"><span>Montant TTC (€)</span><input class="input" name="ttc" type="number" step="0.01" inputmode="decimal" required></label>
        <p class="hint">Le prix HT est calculé avec un taux de TVA de ${seller.vat_rate || 10} % (transport de personnes).</p><button class="btn" type="submit">Appliquer à la dernière ligne</button></form>`);
      s.el.querySelector('#tf').onsubmit = (e) => { e.preventDefault(); readLines(); readHead();
        const rate = Number(seller.vat_rate || 10); const l = draft[draft.length - 1] || (draft.push({ description: 'Course VTC', quantity: 1 }), draft[draft.length - 1]);
        l.quantity = 1; l.vat_rate = rate; l.unit_price_ht = htFromTtc(Number(e.target.ttc.value), rate); s.close(); drawDraft(); };
    });
    const save = async () => {
      readLines(); readHead();
      const clean = draft.filter((l) => String(l.description).trim() || l.unit_price_ht !== '');
      if (clean.some((l) => !String(l.description).trim())) throw new Error('Chaque ligne doit avoir une désignation');
      if (clean.some((l) => l.unit_price_ht === '' || isNaN(Number(l.unit_price_ht)))) throw new Error('Indiquez le prix de chaque ligne');
      const { id, ...patch } = { id: inv.id, client_name: inv.client_name, client_address: inv.client_address, client_email: inv.client_email,
        client_is_business: inv.client_is_business, client_siren: inv.client_siren, client_profile_id: inv.client_profile_id || null,
        service_date: inv.service_date, pickup_address: inv.pickup_address, dropoff_address: inv.dropoff_address,
        payment_terms: inv.payment_terms, payment_method: inv.payment_method, notes: inv.notes };
      inv = await api.updateInvoice(id, patch);
      lines = await api.replaceLines(inv.id, clean.map((l) => ({ ...l, quantity: Number(l.quantity || 1), unit_price_ht: Number(l.unit_price_ht), vat_rate: vatOn ? Number(l.vat_rate ?? seller.vat_rate ?? 10) : 0 })));
      draft = lines.map((l) => ({ ...l }));
    };
    root.querySelector('#save').onclick = (e) => busy(e.target, async () => { await save(); toast('Brouillon enregistré'); drawDraft(); });
    root.querySelector('#prev').onclick = (e) => busy(e.target, async () => {
      await save();
      const blob = await pdfBlob(inv, lines, { seller, original });
      window.open(URL.createObjectURL(blob), '_blank') || download(fileName(inv), blob);
      drawDraft();
    });
    root.querySelector('#del').onclick = async () => {
      if (!(await confirmSheet('Supprimer ce brouillon ?', 'Il n\'a pas encore de numéro : il peut être supprimé sans trace.', { ok: 'Supprimer', danger: true }))) return;
      busy(null, async () => { await api.deleteDraft(inv.id); toast('Brouillon supprimé'); go('/chauffeur/factures', true); });
    };
    root.querySelector('#issue').onclick = (e) => busy(e.target, async () => {
      await save();
      const errs = validateForIssue(inv, lines, seller);
      if (errs.length) {
        const s = sheet(h`<h2>Il manque des informations</h2><ul class="small">${errs.map((x) => h`<li>${x}</li>`)}</ul>
          ${errs.some((x) => /Votre/.test(x)) ? h`<a class="btn" href="#/chauffeur/legal" data-close>Compléter mes informations légales</a>` : h`<button class="btn" data-close>Compris</button>`}`);
        void s; drawDraft(); return;
      }
      const t = computeTotals(lines, inv.vat_regime);
      const ok = await confirmSheet(`Émettre ${inv.kind === 'credit_note' ? 'l\'avoir' : 'la facture'} de ${eur(t.ttc)} ?`,
        'Un numéro définitif lui sera attribué. Ensuite, elle ne pourra plus être modifiée ni supprimée (obligation légale) : une erreur se corrige par un avoir.', { ok: 'Émettre' });
      if (!ok) return drawDraft();
      inv = await api.issueInvoice(inv.id);
      ({ inv, lines, events } = await api.getInvoice(inv.id));
      issuedView();
      toast(`${docName(inv)} ${inv.number} émise`);
    });
  };

  // ---- Facture émise
  function issuedView() {
    if (!ctx.isCurrent()) return; // l'utilisateur a changé d'écran entre-temps
    const t = { ht: inv.total_ht, vat: inv.total_vat, ttc: inv.total_ttc };
    const EV = { created: 'Créée', issued: 'Émise', paid: 'Paiement enregistré', unpaid: 'Paiement annulé', sent: 'Envoyée', credit_note_created: 'Avoir établi' };
    mount(root, h`<div class="screen no-tabs">${topbar(`${docName(inv)} ${inv.number}`)}
      <div class="card"><div class="row between"><div><div class="small muted">${inv.client_name}</div><div class="big-price">${eur(t.ttc)}</div></div>
        <span class="pill ${inv.kind === 'credit_note' ? 'cancelled' : inv.paid_at ? 'completed' : 'accepted'}">${inv.kind === 'credit_note' ? 'Avoir' : inv.paid_at ? 'Payée' : 'En attente'}</span></div>
        <dl class="kv" style="margin-top:12px"><dt>Émise le</dt><dd>${dateShort(inv.issue_date)}</dd><dt>Prestation du</dt><dd>${dateShort(inv.service_date)}</dd>
          ${inv.vat_regime !== 'franchise' ? h`<dt>Total HT</dt><dd>${eur(t.ht)}</dd><dt>TVA</dt><dd>${eur(t.vat)}</dd>` : ''}
          ${inv.paid_at ? h`<dt>Payée le</dt><dd>${dateShort(inv.paid_at)}${inv.payment_method ? ' · ' + PAY[inv.payment_method] : ''}</dd>` : ''}
          ${original ? h`<dt>Avoir sur</dt><dd><a class="link" href="#/chauffeur/facture/${original.id}">${original.number}</a></dd>` : ''}</dl></div>
      <div class="list">${lines.map((l) => h`<div class="item"><div class="grow"><b class="small">${l.description}</b>
        <div class="tiny muted">${Number(l.quantity)} × ${eur(l.unit_price_ht)}${inv.vat_regime !== 'franchise' ? ` HT · TVA ${Number(l.vat_rate)} %` : ''}</div></div><b>${eur(lineTotal(l))}</b></div>`)}</div>

      <div class="btn-row" style="margin-top:12px"><button class="btn" id="pdf">${icon('download', 18)} PDF</button><button class="btn ghost" id="send">${icon('share', 18)} Envoyer</button></div>
      ${inv.kind === 'invoice' ? h`<div class="btn-row" style="margin-top:8px">
        <button class="btn ghost" id="paid">${inv.paid_at ? 'Annuler le paiement' : '✓ Marquer payée'}</button>
        <button class="btn ghost" id="credit">Établir un avoir</button></div>` : ''}
      <details class="card flat" style="margin-top:8px"><summary class="small"><b>Facture électronique (Factur-X)</b></summary>
        <p class="small muted">Format européen accepté par les plateformes de facturation électronique (obligatoire entre professionnels à partir de 2026-2027).
        Le PDF contient le fichier de données ; le fichier XML seul peut aussi être déposé sur votre plateforme.</p>
        <div class="btn-row"><button class="btn ghost small" id="fx-pdf">PDF Factur-X</button><button class="btn ghost small" id="fx-xml">Fichier XML</button></div></details>
      <div class="banner info" style="margin-top:12px">Document définitif : il ne peut plus être modifié ni supprimé. Pour corriger une erreur, établissez un avoir puis une nouvelle facture.</div>

      ${events.length ? h`<div class="section-title">Historique</div><div class="card">${events.map((ev) => h`<div class="row between small" style="padding:4px 0">
        <span>${EV[ev.event] || ev.event}</span><span class="muted">${new Date(ev.at).toLocaleString('fr-FR')}</span></div>`)}</div>` : ''}
    </div>`);
    root.querySelector('#pdf').onclick = (e) => busy(e.target, async () => download(fileName(inv), await pdfBlob(inv, lines, { original })));
    const fxAllowed = async () => { const a = await api.serviceAccess('einvoicing'); if (!a.available) throw new Error('La facture électronique fait partie d\'une formule : contactez l\'équipe.'); };
    root.querySelector('#fx-xml').onclick = (e) => busy(e.target, async () => {
      await fxAllowed();
      download(`${fileName(inv).replace(/\.pdf$/, '')}-factur-x.xml`, new Blob([facturxXml(inv, lines, { original })], { type: 'application/xml' }));
    });
    root.querySelector('#fx-pdf').onclick = (e) => busy(e.target, async () => {
      await fxAllowed();
      const PDFLib = await getPDFLib();
      const base = await invoicePdf(PDFLib, inv, lines, { original });
      download(fileName(inv).replace(/\.pdf$/, '-factur-x.pdf'), new Blob([await facturxPdf(PDFLib, base, facturxXml(inv, lines, { original }), inv)], { type: 'application/pdf' }));
    });
    root.querySelector('#send').onclick = (e) => busy(e.target, async () => {
      const blob = await pdfBlob(inv, lines, { original });
      const shared = await sharePdf(inv, blob, `Bonjour, veuillez trouver ci-joint ${inv.kind === 'credit_note' ? "l'avoir" : 'la facture'} ${inv.number}. Merci !`);
      if (!shared && inv.client_email) {
        location.href = `mailto:${encodeURIComponent(inv.client_email)}?subject=${encodeURIComponent(`${docName(inv)} ${inv.number}`)}&body=${encodeURIComponent(`Bonjour,\n\nVeuillez trouver ci-joint ${inv.kind === 'credit_note' ? "l'avoir" : 'la facture'} ${inv.number} d'un montant de ${eur(inv.total_ttc)}.\n\nCordialement`)}`;
      }
      if (!inv.sent_at) { inv = await api.updateInvoice(inv.id, { sent_at: new Date().toISOString() }); }
      if (inv.client_profile_id) {
        // la facture est aussi visible dans l'espace du client : on le prévient par la messagerie
        await api.sendMessage({ client_id: inv.client_profile_id, driver_id: inv.driver_id, body: `📄 ${docName(inv)} ${inv.number} (${eur(inv.total_ttc)}) disponible dans votre profil, rubrique « Mes factures ».` }).catch(() => {});
      }
    });
    root.querySelector('#paid')?.addEventListener('click', (e) => {
      if (inv.paid_at) return busy(e.target, async () => { inv = await api.updateInvoice(inv.id, { paid_at: null }); ({ events } = await api.getInvoice(inv.id)); issuedView(); });
      const s = sheet(h`<h2>Paiement reçu</h2><form id="pf"><label class="field"><span>Date</span><input class="input" type="date" name="d" value="${isoDate(new Date())}" required></label>
        <label class="field"><span>Moyen</span><select class="input" name="m">${Object.entries(PAY).map(([k, l]) => h`<option value="${k}" ${inv.payment_method === k ? raw('selected') : ''}>${l}</option>`)}</select></label>
        <button class="btn" type="submit">Enregistrer</button></form>`);
      s.el.querySelector('#pf').onsubmit = (ev) => { ev.preventDefault(); const v = formData(ev.target);
        busy(ev.target.querySelector('button'), async () => { inv = await api.updateInvoice(inv.id, { paid_at: new Date(v.d + 'T12:00:00').toISOString(), payment_method: v.m });
          s.close(); ({ events } = await api.getInvoice(inv.id)); toast('Paiement enregistré'); issuedView(); }); };
    });
    root.querySelector('#credit')?.addEventListener('click', async () => {
      if (!(await confirmSheet('Établir un avoir ?', `Un avoir annule tout ou partie de la facture ${inv.number}. Il est créé en brouillon : vous pourrez ajuster les montants avant de l'émettre.`, { ok: 'Créer l\'avoir' }))) return;
      busy(null, async () => { const id = await api.createCreditNote(inv.id); go(`/chauffeur/facture/${id}`); });
    });
  }
  drawDraft();
}

// ---------------------------------------------------------------- Lecture (client)
export async function view(ctx) {
  const { api, root, params } = ctx;
  const { inv, lines } = await api.getInvoice(params.id);
  const original = inv.original_invoice_id ? (await api.getInvoice(inv.original_invoice_id).catch(() => null))?.inv : null;
  const s = inv.seller || {};
  mount(root, h`<div class="screen no-tabs">${topbar(`${docName(inv)} ${inv.number}`)}
    <div class="card"><div class="small muted">${s.legal_name || ''}</div><div class="big-price">${eur(inv.total_ttc)}</div>
      <dl class="kv" style="margin-top:12px"><dt>Émise le</dt><dd>${dateShort(inv.issue_date)}</dd><dt>Prestation du</dt><dd>${dateShort(inv.service_date)}</dd>
      ${inv.pickup_address ? h`<dt>Trajet</dt><dd class="small">${inv.pickup_address} → ${inv.dropoff_address || ''}</dd>` : ''}
      ${inv.paid_at ? h`<dt>Payée le</dt><dd>${dateShort(inv.paid_at)}</dd>` : ''}</dl></div>
    <div class="list">${lines.map((l) => h`<div class="item"><div class="grow small">${l.description}</div><b>${eur(lineTotal(l))}</b></div>`)}</div>
    <button class="btn" id="pdf" style="margin-top:12px">${icon('download', 18)} Télécharger le PDF</button></div>`);
  root.querySelector('#pdf').onclick = (e) => busy(e.target, async () => download(fileName(inv), await pdfBlob(inv, lines, { original })));
}
