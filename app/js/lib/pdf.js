// Facture / avoir au format PDF (A4), généré sur l'appareil avec pdf-lib (app/vendor).
import { computeTotals, lineTotal, legalMentions } from './invoice.js';

const fmtEur = (n) => new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(Number(n || 0));
const fmtDate = (d) => (d ? new Date(String(d).length === 10 ? d + 'T12:00:00' : d).toLocaleDateString('fr-FR') : '—');
const fmtQty = (n) => Number(n).toLocaleString('fr-FR', { maximumFractionDigits: 2 });

/**
 * @param {any} PDFLib  module pdf-lib (window.PDFLib)
 * @returns {Promise<Uint8Array>}
 */
export async function invoicePdf(PDFLib, inv, lines, { seller: liveSeller, original } = {}) {
  const { PDFDocument, StandardFonts, rgb } = PDFLib;
  const doc = await PDFDocument.create();
  const s = inv.seller || liveSeller || {};
  const isCredit = inv.kind === 'credit_note';
  const sellerName = s.legal_name || `${s.first_name || ''} ${s.last_name || ''}`.trim();
  doc.setTitle(`${isCredit ? 'Avoir' : 'Facture'} ${inv.number || 'brouillon'}`);
  doc.setAuthor(sellerName || 'Chauffeur VTC');
  doc.setCreator('VTC Direct');

  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const charset = new Set(font.getCharacterSet());
  // remplace les caractères absents de la police standard (flèches, espaces fines…)
  const clean = (t) => String(t ?? '').replace(/[   ]/g, ' ').replace(/→/g, '->')
    .split('').map((c) => (charset.has(c.codePointAt(0)) || c === '\n' ? c : '?')).join('');

  const ink = rgb(0.06, 0.09, 0.16), muted = rgb(0.36, 0.39, 0.47), line = rgb(0.89, 0.9, 0.93);
  const W = 595.28, H = 841.89, M = 48;
  let page = doc.addPage([W, H]);
  let y = H - M;

  const text = (t, x, yy, { size = 10, f = font, color = ink, align = 'left', width } = {}) => {
    const str = clean(t);
    let xx = x;
    if (align === 'right') xx = x - f.widthOfTextAtSize(str, size);
    page.drawText(str, { x: xx, y: yy, size, font: f, color, maxWidth: width });
  };
  const wrap = (t, width, size = 10, f = font) => {
    const out = [];
    for (const para of clean(t).split('\n')) {
      let cur = '';
      for (const w of para.split(' ')) {
        const tryS = cur ? cur + ' ' + w : w;
        if (f.widthOfTextAtSize(tryS, size) <= width) cur = tryS;
        else { if (cur) out.push(cur); cur = w; }
      }
      out.push(cur);
    }
    return out;
  };
  let onNewPage = null;
  const ensure = (needed) => { if (y - needed < M + 20) { page = doc.addPage([W, H]); y = H - M; onNewPage?.(); } };

  // En-tête
  text(isCredit ? 'AVOIR' : 'FACTURE', M, y - 18, { size: 22, f: bold });
  text(`N° ${inv.number || 'brouillon — non émise'}`, M, y - 38, { size: 11, f: bold });
  text(`Date d'émission : ${fmtDate(inv.issue_date)}`, M, y - 54, { color: muted });
  text(`Date de la prestation : ${fmtDate(inv.service_date)}`, M, y - 68, { color: muted });
  let leftY = y - 68;
  if (isCredit && original) { leftY -= 14; text(`Avoir sur la facture n° ${original.number} du ${fmtDate(original.issue_date)}`, M, leftY, { color: muted }); }
  if (inv.status !== 'issued') { leftY -= 18; text('BROUILLON — sans valeur comptable', M, leftY, { f: bold, color: rgb(0.7, 0.14, 0.09) }); }

  // Vendeur (encadré à droite)
  const sellerLines = [
    [sellerName + (s.legal_form ? ' — ' + s.legal_form : ''), bold],
    [s.address_line], [`${s.postal_code || ''} ${s.city || ''}`.trim()],
    [s.siret ? `SIRET : ${s.siret}` : ''], [s.vat_number ? `TVA intracom. : ${s.vat_number}` : ''],
    [s.evtc_number ? `Registre VTC : ${s.evtc_number}` : ''], [s.phone], [s.email],
  ].filter(([t]) => t);
  const bx = W - M - 220, bh = sellerLines.length * 13 + 16;
  page.drawRectangle({ x: bx, y: y - bh, width: 220, height: bh, borderColor: line, borderWidth: 1 });
  sellerLines.forEach(([t, f], i) => text(t, bx + 10, y - 18 - i * 13, { f: f || font, size: 9.5, width: 200 }));
  y = Math.min(leftY, y - bh) - 22;

  // Client
  const clientLines = [inv.client_name, ...(inv.client_address ? String(inv.client_address).split('\n') : []),
    inv.client_siren ? `SIREN : ${inv.client_siren}` : ''].filter(Boolean);
  const ch = clientLines.length * 13 + 26;
  page.drawRectangle({ x: M, y: y - ch, width: 260, height: ch, borderColor: line, borderWidth: 1 });
  text('Client', M + 10, y - 14, { size: 8.5, color: muted });
  clientLines.forEach((t, i) => text(t, M + 10, y - 28 - i * 13, { f: i === 0 ? bold : font, width: 240 }));
  y -= ch + 18;

  text('Nature : prestation de services — transport de personnes (VTC)', M, y, { color: muted }); y -= 13;
  if (inv.pickup_address) {
    for (const l of wrap(`Trajet : ${inv.pickup_address} -> ${inv.dropoff_address || ''}`, W - 2 * M)) { text(l, M, y, { color: muted }); y -= 13; }
  }
  y -= 10;

  // Tableau des prestations
  const R = { qty: W - M - 205, pu: W - M - 125, vat: W - M - 82, tot: W - M }; // bords droits des colonnes
  const header = () => {
    text('DÉSIGNATION', M, y, { size: 8, f: bold, color: muted });
    text('QTÉ', R.qty, y, { size: 8, f: bold, color: muted, align: 'right' });
    text('P.U. HT', R.pu, y, { size: 8, f: bold, color: muted, align: 'right' });
    text('TVA', R.vat, y, { size: 8, f: bold, color: muted, align: 'right' });
    text('TOTAL HT', R.tot, y, { size: 8, f: bold, color: muted, align: 'right' });
    y -= 6; page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 1.5, color: ink }); y -= 14;
  };
  header();
  onNewPage = header;
  for (const l of lines) {
    const desc = wrap(l.description, R.qty - M - 40);
    ensure(desc.length * 12 + 12);
    desc.forEach((d, i) => text(d, M, y - i * 12));
    text(fmtQty(l.quantity), R.qty, y, { align: 'right' });
    text(fmtEur(l.unit_price_ht), R.pu, y, { align: 'right' });
    text(inv.vat_regime === 'franchise' ? '—' : `${Number(l.vat_rate)} %`, R.vat, y, { align: 'right' });
    text(fmtEur(lineTotal(l)), R.tot, y, { align: 'right' });
    y -= desc.length * 12 + 4;
    page.drawLine({ start: { x: M, y: y + 2 }, end: { x: W - M, y: y + 2 }, thickness: 0.5, color: line });
    y -= 10;
  }

  onNewPage = null;
  // Totaux
  const t = computeTotals(lines, inv.vat_regime);
  ensure(90);
  const tx = W - M - 220;
  const row = (label, val, f = font, size = 10) => { text(label, tx, y, { f, size }); text(val, W - M, y, { f, size, align: 'right' }); y -= size + 6; };
  row('Total HT', fmtEur(t.ht));
  for (const [rate, v] of Object.entries(t.byRate)) row(`TVA ${rate} %`, fmtEur(v));
  page.drawLine({ start: { x: tx, y: y + 10 }, end: { x: W - M, y: y + 10 }, thickness: 1.5, color: ink });
  y -= 4;
  row('Total TTC', fmtEur(t.ttc), bold, 13);
  if (inv.paid_at) { y -= 4; text(`Payée le ${fmtDate(inv.paid_at)}${inv.payment_method ? ' (' + inv.payment_method + ')' : ''}`, M, y, { f: bold }); y -= 16; }

  // Mentions légales
  y -= 10;
  for (const m of [...legalMentions(inv), ...(s.invoice_footer ? [s.invoice_footer] : [])]) {
    const ls = wrap(m, W - 2 * M, 8.5);
    ensure(ls.length * 11 + 4);
    ls.forEach((l) => { text(l, M, y, { size: 8.5, color: muted }); y -= 11; });
    y -= 3;
  }

  // Pagination
  const pages = doc.getPages();
  pages.forEach((p, i) => {
    page = p;
    text(`${inv.number || 'Brouillon'} — page ${i + 1}/${pages.length}`, W - M, 24, { size: 8, color: muted, align: 'right' });
  });
  return doc.save();
}
