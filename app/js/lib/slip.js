// Bon de réservation VTC (justificatif de réservation préalable) — arrêté du 6 août 2025.
// Les 7 mentions : exploitant (nom + coordonnées), n° d'inscription au registre VTC, SIREN/SIRET,
// nom et téléphone du client, date et heure de la réservation, date et heure de prise en charge, lieu de prise en charge.

const dt = (d) => new Date(d).toLocaleString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });

/** Liste les mentions obligatoires manquantes (vide = bon complet) */
export function slipMissing(b, legal, profile) {
  const m = [];
  if (!legal?.legal_name && !(profile?.first_name || profile?.last_name)) m.push('Nom ou raison sociale de l\'exploitant');
  if (!legal?.address_line || !legal?.city) m.push('Adresse de l\'exploitant');
  if (!profile?.phone) m.push('Téléphone de l\'exploitant (votre profil)');
  if (!legal?.evtc_number) m.push('Numéro d\'inscription au registre VTC');
  if (!legal?.siren && !legal?.siret) m.push('Numéro SIREN ou SIRET');
  if (!b?.client_name) m.push('Nom du client');
  if (!b?.client_phone) m.push('Téléphone du client');
  if (!b?.created_at) m.push('Date et heure de la réservation');
  if (!b?.pickup_at) m.push('Date et heure de prise en charge');
  if (!b?.pickup_address) m.push('Lieu de prise en charge');
  return m;
}

/** Les lignes du bon, dans l'ordre de l'arrêté (utilisées pour l'écran et le PDF) */
export function slipRows(b, legal, profile) {
  const exploitant = legal?.legal_name || `${profile?.first_name || ''} ${profile?.last_name || ''}`.trim();
  const adresse = [legal?.address_line, `${legal?.postal_code || ''} ${legal?.city || ''}`.trim()].filter(Boolean).join(', ');
  return [
    ['1. Exploitant', `${exploitant}${legal?.legal_form ? ' (' + legal.legal_form + ')' : ''}`, `${adresse}${profile?.phone ? ' · Tél. ' + profile.phone : ''}${profile?.email ? ' · ' + profile.email : ''}`],
    ['2. N° d\'inscription au registre VTC', legal?.evtc_number || '—'],
    ['3. N° SIREN / SIRET', legal?.siret || legal?.siren || '—'],
    ['4. Client', b.client_name || '—', b.client_phone ? 'Tél. ' + b.client_phone : '—'],
    ['5. Date et heure de la réservation', b.created_at ? dt(b.created_at) : '—'],
    ['6. Date et heure de prise en charge', b.pickup_at ? dt(b.pickup_at) : '—'],
    ['7. Lieu de prise en charge', b.pickup_address || '—'],
  ];
}

export async function slipPdf(PDFLib, b, legal, profile, driver) {
  const { PDFDocument, StandardFonts, rgb } = PDFLib;
  const doc = await PDFDocument.create();
  doc.setTitle(`Bon de réservation ${String(b.id).slice(0, 8).toUpperCase()}`);
  doc.setCreator('Mon Chauffeur');
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const charset = new Set(font.getCharacterSet());
  const clean = (t) => String(t ?? '').replace(/[   ]/g, ' ').replace(/→/g, '->').split('').map((c) => (charset.has(c.codePointAt(0)) ? c : '?')).join('');
  const ink = rgb(0.06, 0.09, 0.16), muted = rgb(0.36, 0.39, 0.47), line = rgb(0.85, 0.87, 0.9);
  const W = 595.28, H = 841.89, M = 48;
  const page = doc.addPage([W, H]);
  let y = H - M;
  const text = (t, x, yy, o = {}) => page.drawText(clean(t), { x, y: yy, size: o.size || 10.5, font: o.f || font, color: o.color || ink });
  const wrap = (t, width, size = 10.5, f = font) => {
    const out = []; let cur = '';
    for (const w of clean(t).split(' ')) { const s = cur ? cur + ' ' + w : w; if (f.widthOfTextAtSize(s, size) <= width) cur = s; else { if (cur) out.push(cur); cur = w; } }
    if (cur) out.push(cur); return out;
  };

  text('BON DE RÉSERVATION VTC', M, y - 16, { size: 20, f: bold });
  text('Justificatif de réservation préalable — arrêté du 6 août 2025', M, y - 34, { color: muted });
  text(`Réf. ${String(b.id).slice(0, 8).toUpperCase()}`, W - M - 90, y - 16, { f: bold });
  y -= 62;
  page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 1.5, color: ink });
  y -= 24;

  for (const [label, main, sub] of slipRows(b, legal, profile)) {
    text(label, M, y, { size: 9, f: bold, color: muted });
    y -= 15;
    for (const l of wrap(main, W - 2 * M, 12, bold)) { text(l, M, y, { size: 12, f: bold }); y -= 15; }
    if (sub) for (const l of wrap(sub, W - 2 * M)) { text(l, M, y); y -= 13; }
    y -= 8;
    page.drawLine({ start: { x: M, y: y + 2 }, end: { x: W - M, y: y + 2 }, thickness: 0.5, color: line });
    y -= 14;
  }

  y -= 4;
  text('Informations complémentaires', M, y, { size: 9, f: bold, color: muted }); y -= 15;
  const extra = [
    `Destination : ${b.dropoff_address || '—'}`,
    `Passagers : ${b.passengers ?? '—'} · Bagages : ${b.luggage ?? 0}${b.price != null ? ` · Prix convenu : ${Number(b.price).toFixed(2).replace('.', ',')} € TTC` : ''}`,
    driver && (driver.vehicle_brand || driver.vehicle_model || driver.vehicle_plate) ? `Véhicule : ${[driver.vehicle_brand, driver.vehicle_model, driver.vehicle_color].filter(Boolean).join(' ')}${driver.vehicle_plate ? ' · ' + driver.vehicle_plate : ''}` : '',
    legal?.vtc_card_number ? `Carte professionnelle VTC : ${legal.vtc_card_number}` : '',
  ].filter(Boolean);
  for (const e of extra) for (const l of wrap(e, W - 2 * M)) { text(l, M, y); y -= 13; }
  y -= 14;
  text('Course effectuée sur réservation préalable.', M, y, { f: bold });
  text(`Document généré le ${new Date().toLocaleString('fr-FR')} par l'application Mon Chauffeur.`, M, 30, { size: 8, color: muted });
  return doc.save();
}
