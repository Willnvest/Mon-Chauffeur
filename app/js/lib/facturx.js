// Facture électronique : XML « CII » (norme européenne EN 16931, profil Factur-X BASIC)
// et PDF avec ce XML intégré (Factur-X). Format accepté par les plateformes de dématérialisation (PA/PDP).
import { computeTotals, lineTotal } from './invoice.js';

const PROFILE = 'urn:cen.eu:en16931:2017#compliant#urn:factur-x.eu:1p0:basic';
const FRANCHISE = 'TVA non applicable, art. 293 B du CGI';
const x = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const amt = (n) => (Math.round((Math.abs(Number(n)) + Number.EPSILON) * 100) / 100).toFixed(2);
const d102 = (d) => String(d || '').slice(0, 10).replace(/-/g, '');
const tag = (name, value, attrs = '') => (value == null || value === '' ? '' : `<${name}${attrs}>${x(value)}</${name}>`);

function party(role, p) {
  return `<ram:${role}>${tag('ram:Name', p.name)}${p.siren ? `<ram:SpecifiedLegalOrganization>${tag('ram:ID', p.siren, ' schemeID="0002"')}</ram:SpecifiedLegalOrganization>` : ''}`
    + `<ram:PostalTradeAddress>${tag('ram:PostcodeCode', p.postal_code)}${tag('ram:LineOne', p.address)}${tag('ram:CityName', p.city)}<ram:CountryID>FR</ram:CountryID></ram:PostalTradeAddress>`
    + (p.email ? `<ram:URIUniversalCommunication>${tag('ram:URIID', p.email, ' schemeID="EM"')}</ram:URIUniversalCommunication>` : '')
    + (p.vat ? `<ram:SpecifiedTaxRegistration>${tag('ram:ID', p.vat, ' schemeID="VA"')}</ram:SpecifiedTaxRegistration>` : '')
    + `</ram:${role}>`;
}

/** Adresse du client « 12 rue X, 13001 Marseille » → éléments séparés (au mieux) */
export function splitAddress(a) {
  const m = String(a || '').match(/^(.*?)[,\s]+(\d{5})\s+(.+)$/);
  return m ? { address: m[1].trim(), postal_code: m[2], city: m[3].trim() } : { address: a || '', postal_code: '', city: '' };
}

/** @returns {string} XML CII Factur-X BASIC */
export function facturxXml(inv, lines, { original } = {}) {
  if (inv.status !== 'issued' || !inv.number) throw new Error('Seule une facture émise peut être transmise');
  const s = inv.seller || {};
  const franchise = inv.vat_regime === 'franchise';
  const credit = inv.kind === 'credit_note';
  const t = computeTotals(lines, inv.vat_regime);
  const groups = {};
  lines.forEach((l) => {
    const rate = franchise ? 0 : Number(l.vat_rate || 0);
    const k = `${franchise ? 'E' : rate > 0 ? 'S' : 'Z'}|${rate}`;
    groups[k] = (groups[k] || 0) + lineTotal(l);
  });
  // TVA par catégorie (règle EN 16931 BR-CO-17 : base × taux, arrondi) ; total TVA = somme des catégories (BR-CO-14)
  const r2 = (v) => Math.round((v + Number.EPSILON) * 100) / 100;
  const taxTotal = r2(Object.entries(groups).reduce((sum, [k, base]) => sum + r2((base * Number(k.split('|')[1])) / 100), 0));
  const items = lines.map((l, i) => {
    const rate = franchise ? 0 : Number(l.vat_rate || 0);
    return `<ram:IncludedSupplyChainTradeLineItem>`
      + `<ram:AssociatedDocumentLineDocument><ram:LineID>${i + 1}</ram:LineID></ram:AssociatedDocumentLineDocument>`
      + `<ram:SpecifiedTradeProduct>${tag('ram:Name', l.description)}</ram:SpecifiedTradeProduct>`
      + `<ram:SpecifiedLineTradeAgreement><ram:NetPriceProductTradePrice><ram:ChargeAmount>${amt(l.unit_price_ht)}</ram:ChargeAmount></ram:NetPriceProductTradePrice></ram:SpecifiedLineTradeAgreement>`
      + `<ram:SpecifiedLineTradeDelivery><ram:BilledQuantity unitCode="C62">${Math.abs(Number(l.quantity))}</ram:BilledQuantity></ram:SpecifiedLineTradeDelivery>`
      + `<ram:SpecifiedLineTradeSettlement><ram:ApplicableTradeTax><ram:TypeCode>VAT</ram:TypeCode><ram:CategoryCode>${franchise ? 'E' : rate > 0 ? 'S' : 'Z'}</ram:CategoryCode><ram:RateApplicablePercent>${rate}</ram:RateApplicablePercent></ram:ApplicableTradeTax>`
      + `<ram:SpecifiedTradeSettlementLineMonetarySummation><ram:LineTotalAmount>${amt(lineTotal(l))}</ram:LineTotalAmount></ram:SpecifiedTradeSettlementLineMonetarySummation></ram:SpecifiedLineTradeSettlement>`
      + `</ram:IncludedSupplyChainTradeLineItem>`;
  }).join('');
  const taxes = Object.entries(groups).map(([k, base]) => {
    const [cat, rate] = k.split('|');
    return `<ram:ApplicableTradeTax><ram:CalculatedAmount>${amt((base * Number(rate)) / 100)}</ram:CalculatedAmount><ram:TypeCode>VAT</ram:TypeCode>`
      + (cat === 'E' ? tag('ram:ExemptionReason', FRANCHISE) : '')
      + `<ram:BasisAmount>${amt(base)}</ram:BasisAmount><ram:CategoryCode>${cat}</ram:CategoryCode>`
      + (cat === 'E' ? '<ram:ExemptionReasonCode>VATEX-FR-FRANCHISE</ram:ExemptionReasonCode>' : '')
      + `<ram:RateApplicablePercent>${rate}</ram:RateApplicablePercent></ram:ApplicableTradeTax>`;
  }).join('');
  const buyer = { name: inv.client_name, siren: inv.client_is_business ? inv.client_siren : null, email: inv.client_email, ...splitAddress(inv.client_address) };
  const seller = { name: s.legal_name || `${s.first_name || ''} ${s.last_name || ''}`.trim(), siren: s.siren || String(s.siret || '').slice(0, 9),
    address: s.address_line, postal_code: s.postal_code, city: s.city, email: s.email, vat: franchise ? null : s.vat_number };
  return `<?xml version="1.0" encoding="UTF-8"?>
<rsm:CrossIndustryInvoice xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100" xmlns:ram="urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100" xmlns:qdt="urn:un:unece:uncefact:data:standard:QualifiedDataType:100" xmlns:udt="urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100">`
    + `<rsm:ExchangedDocumentContext><ram:GuidelineSpecifiedDocumentContextParameter><ram:ID>${PROFILE}</ram:ID></ram:GuidelineSpecifiedDocumentContextParameter></rsm:ExchangedDocumentContext>`
    + `<rsm:ExchangedDocument>${tag('ram:ID', inv.number)}<ram:TypeCode>${credit ? 381 : 380}</ram:TypeCode>`
    + `<ram:IssueDateTime><udt:DateTimeString format="102">${d102(inv.issue_date)}</udt:DateTimeString></ram:IssueDateTime>`
    + (franchise ? `<ram:IncludedNote>${tag('ram:Content', FRANCHISE)}</ram:IncludedNote>` : '')
    + (inv.client_is_business ? `<ram:IncludedNote>${tag('ram:Content', 'Pénalités de retard : taux BCE + 10 points. Indemnité forfaitaire pour frais de recouvrement : 40 €. Pas d\'escompte.')}<ram:SubjectCode>PMT</ram:SubjectCode></ram:IncludedNote>` : '')
    + `</rsm:ExchangedDocument><rsm:SupplyChainTradeTransaction>${items}`
    + `<ram:ApplicableHeaderTradeAgreement>${party('SellerTradeParty', seller)}${party('BuyerTradeParty', buyer)}</ram:ApplicableHeaderTradeAgreement>`
    + `<ram:ApplicableHeaderTradeDelivery><ram:ActualDeliverySupplyChainEvent><ram:OccurrenceDateTime><udt:DateTimeString format="102">${d102(inv.service_date || inv.issue_date)}</udt:DateTimeString></ram:OccurrenceDateTime></ram:ActualDeliverySupplyChainEvent></ram:ApplicableHeaderTradeDelivery>`
    + `<ram:ApplicableHeaderTradeSettlement><ram:InvoiceCurrencyCode>EUR</ram:InvoiceCurrencyCode>${taxes}`
    + (inv.payment_terms ? `<ram:SpecifiedTradePaymentTerms>${tag('ram:Description', inv.payment_terms)}</ram:SpecifiedTradePaymentTerms>` : '')
    + `<ram:SpecifiedTradeSettlementHeaderMonetarySummation><ram:LineTotalAmount>${amt(t.ht)}</ram:LineTotalAmount><ram:TaxBasisTotalAmount>${amt(t.ht)}</ram:TaxBasisTotalAmount>`
    + `<ram:TaxTotalAmount currencyID="EUR">${amt(taxTotal)}</ram:TaxTotalAmount><ram:GrandTotalAmount>${amt(t.ht + taxTotal)}</ram:GrandTotalAmount>`
    + `<ram:DuePayableAmount>${amt(inv.paid_at ? 0 : t.ht + taxTotal)}</ram:DuePayableAmount></ram:SpecifiedTradeSettlementHeaderMonetarySummation>`
    + (credit && original?.number ? `<ram:InvoiceReferencedDocument>${tag('ram:IssuerAssignedID', original.number)}</ram:InvoiceReferencedDocument>` : '')
    + `</ram:ApplicableHeaderTradeSettlement></rsm:SupplyChainTradeTransaction></rsm:CrossIndustryInvoice>`;
}

/** PDF lisible + XML intégré (pièce jointe « factur-x.xml », relation « Data ») */
export async function facturxPdf(PDFLib, pdfBytes, xml, inv) {
  const doc = await PDFLib.PDFDocument.load(pdfBytes);
  const now = new Date();
  await doc.attach(new TextEncoder().encode(xml), 'factur-x.xml', {
    mimeType: 'text/xml', description: 'Factur-X', creationDate: now, modificationDate: now,
    afRelationship: PDFLib.AFRelationship?.Data,
  });
  doc.setSubject(`Factur-X ${inv.number}`);
  doc.setKeywords(['Factur-X', 'BASIC', inv.number]);
  return doc.save({ useObjectStreams: false });
}
