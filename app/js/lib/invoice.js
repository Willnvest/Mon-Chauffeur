// Facturation : calculs (identiques à ceux de la base) et document imprimable / PDF
import { eur, dateShort, escapeHtml as e } from './format.js';

const r2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

export function lineTotal(l) { return r2(Number(l.quantity) * Number(l.unit_price_ht)); }

/** Totaux HT / TVA / TTC — même règle d'arrondi que public.issue_invoice() (arrondi par ligne) */
export function computeTotals(lines, vatRegime = 'franchise') {
  let ht = 0, vat = 0;
  const byRate = {};
  for (const l of lines) {
    const lht = lineTotal(l);
    const rate = vatRegime === 'franchise' ? 0 : Number(l.vat_rate || 0);
    const lvat = r2((lht * rate) / 100);
    ht += lht; vat += lvat;
    if (rate > 0) byRate[rate] = r2((byRate[rate] || 0) + lvat);
  }
  return { ht: r2(ht), vat: r2(vat), ttc: r2(ht + vat), byRate };
}

/** Prix TTC → HT pour une saisie « au prix client » */
export function htFromTtc(ttc, rate) { return r2(Number(ttc) / (1 + Number(rate) / 100)); }

/** Contrôle avant émission (le serveur refait les mêmes contrôles) */
export function validateForIssue(inv, lines, sellerPrivate) {
  const errors = [];
  if (!inv.client_name || !inv.client_name.trim()) errors.push('Nom du client manquant');
  if (inv.client_is_business && !/^\d{9}$/.test(inv.client_siren || '')) errors.push('SIREN du client professionnel manquant (9 chiffres)');
  if (inv.client_is_business && !inv.client_address) errors.push('Adresse du client professionnel manquante');
  if (!lines.length) errors.push('Ajoutez au moins une prestation');
  if (lines.some((l) => !l.description || !l.description.trim())) errors.push('Une prestation n\'a pas de description');
  const sp = sellerPrivate || {};
  if (!sp.legal_name) errors.push('Votre nom ou raison sociale (Profil › Informations légales)');
  if (!/^\d{14}$/.test(sp.siret || '')) errors.push('Votre SIRET (14 chiffres)');
  if (!sp.address_line || !sp.postal_code || !sp.city) errors.push('Votre adresse professionnelle');
  const t = computeTotals(lines, inv.vat_regime);
  if (inv.kind !== 'credit_note' && t.ht < 0) errors.push('Total négatif : utilisez un avoir');
  return errors;
}

/** Mentions légales en pied de facture */
export function legalMentions(inv) {
  const m = [];
  if (inv.vat_regime === 'franchise') m.push('TVA non applicable, art. 293 B du CGI.');
  m.push(`Conditions de paiement : ${inv.payment_terms || 'paiement à réception'}.`);
  if (inv.client_is_business) {
    m.push("En cas de retard de paiement : pénalités au taux d'intérêt appliqué par la BCE à son opération de refinancement la plus récente majoré de 10 points, et indemnité forfaitaire pour frais de recouvrement de 40 € (art. L441-10 du Code de commerce).");
    m.push("Pas d'escompte pour paiement anticipé.");
  }
  return m;
}

/** Document HTML autonome (impression → « Enregistrer en PDF ») */
export function invoiceHtml(inv, lines, { seller: liveSeller, original } = {}) {
  const s = inv.seller || liveSeller || {};
  const t = computeTotals(lines, inv.vat_regime);
  const isCredit = inv.kind === 'credit_note';
  const title = `${isCredit ? 'Avoir' : 'Facture'} ${inv.number || '(brouillon)'}`;
  const sellerName = s.legal_name || `${s.first_name || ''} ${s.last_name || ''}`.trim();
  const rows = lines.map((l) => `<tr><td>${e(l.description)}</td><td class="n">${Number(l.quantity).toLocaleString('fr-FR')}</td>
    <td class="n">${eur(l.unit_price_ht)}</td><td class="n">${inv.vat_regime === 'franchise' ? '—' : Number(l.vat_rate) + ' %'}</td>
    <td class="n">${eur(lineTotal(l))}</td></tr>`).join('');
  const vatRows = Object.entries(t.byRate).map(([rate, v]) => `<tr><td>TVA ${rate} %</td><td class="n">${eur(v)}</td></tr>`).join('');
  return `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><title>${e(title)}</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  *{box-sizing:border-box} body{font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#0f1729;margin:0;padding:32px;font-size:13px;line-height:1.45}
  .top{display:flex;justify-content:space-between;gap:24px;flex-wrap:wrap} h1{font-size:24px;margin:0 0 4px}
  .muted{color:#5b6478} .box{border:1px solid #e3e6ec;border-radius:10px;padding:12px 14px;min-width:240px}
  table{width:100%;border-collapse:collapse;margin-top:20px} th{text-align:left;font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:#5b6478;border-bottom:2px solid #0f1729;padding:6px 4px}
  td{padding:8px 4px;border-bottom:1px solid #e3e6ec;vertical-align:top} .n{text-align:right;white-space:nowrap}
  .totals{margin-left:auto;width:280px;margin-top:12px} .totals td{border:none;padding:4px} .grand td{font-weight:700;font-size:16px;border-top:2px solid #0f1729}
  .legal{margin-top:28px;font-size:11px;color:#5b6478} .badge{display:inline-block;background:#fdecea;color:#b42318;padding:2px 8px;border-radius:99px;font-weight:600}
  @media print{body{padding:0} .noprint{display:none}}
</style></head><body>
<div class="top">
  <div><h1>${isCredit ? 'AVOIR' : 'FACTURE'}</h1>
    <div><strong>N° ${e(inv.number || 'brouillon — non émise')}</strong></div>
    <div class="muted">Date d'émission : ${inv.issue_date ? dateShort(inv.issue_date) : '—'}</div>
    <div class="muted">Date de la prestation : ${inv.service_date ? dateShort(inv.service_date) : '—'}</div>
    ${isCredit && original ? `<div class="muted">Avoir sur la facture n° ${e(original.number)} du ${dateShort(original.issue_date)}</div>` : ''}
    ${inv.status !== 'issued' ? '<p><span class="badge">BROUILLON — sans valeur comptable</span></p>' : ''}
  </div>
  <div class="box"><strong>${e(sellerName)}${s.legal_form ? ' — ' + e(s.legal_form) : ''}</strong><br>
    ${e(s.address_line || '')}<br>${e(s.postal_code || '')} ${e(s.city || '')}<br>
    SIRET : ${e(s.siret || '—')}${s.vat_number ? '<br>TVA intracom. : ' + e(s.vat_number) : ''}
    ${s.evtc_number ? '<br>Registre VTC : ' + e(s.evtc_number) : ''}
    ${s.phone ? '<br>' + e(s.phone) : ''}${s.email ? '<br>' + e(s.email) : ''}</div>
</div>
<div class="box" style="margin-top:18px;max-width:360px"><span class="muted">Client</span><br><strong>${e(inv.client_name)}</strong>
  ${inv.client_address ? '<br>' + e(inv.client_address).replace(/\n/g, '<br>') : ''}
  ${inv.client_siren ? '<br>SIREN : ' + e(inv.client_siren) : ''}</div>
<p class="muted" style="margin-top:16px">Nature : prestation de services — transport de personnes (VTC)${inv.pickup_address ? `<br>Trajet : ${e(inv.pickup_address)} → ${e(inv.dropoff_address || '')}` : ''}</p>
<table><thead><tr><th>Désignation</th><th class="n">Qté</th><th class="n">P.U. HT</th><th class="n">TVA</th><th class="n">Total HT</th></tr></thead><tbody>${rows}</tbody></table>
<table class="totals"><tr><td>Total HT</td><td class="n">${eur(t.ht)}</td></tr>${vatRows}
  <tr class="grand"><td>Total TTC</td><td class="n">${eur(t.ttc)}</td></tr></table>
${inv.paid_at ? `<p><strong>Payée le ${dateShort(inv.paid_at)}</strong>${inv.payment_method ? ' (' + e(inv.payment_method) + ')' : ''}</p>` : ''}
<div class="legal">${legalMentions(inv).map((x) => `<div>${e(x)}</div>`).join('')}
${s.invoice_footer ? `<div style="margin-top:8px">${e(s.invoice_footer)}</div>` : ''}</div>
<p class="noprint" style="margin-top:24px"><button onclick="window.print()" style="padding:12px 18px;border-radius:10px;border:0;background:#0f1729;color:#fff;font-size:15px">Imprimer / Enregistrer en PDF</button></p>
</body></html>`;
}

/** Export tableur (CSV au format Excel français : séparateur « ; », BOM UTF-8) */
export function toCsv(rows, columns) {
  const esc = (v) => {
    if (v == null) return '';
    const s = typeof v === 'number' ? String(v).replace('.', ',') : String(v);
    return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = columns.map((c) => esc(c.label)).join(';');
  const body = rows.map((r) => columns.map((c) => esc(typeof c.value === 'function' ? c.value(r) : r[c.value])).join(';'));
  return '﻿' + [head, ...body].join('\r\n');
}
